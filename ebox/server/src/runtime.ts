import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { Message, Models } from '@earendil-works/pi-ai'
import { Harness } from '@earendil-works/pi-durable'
import type { ContextEdit, Conversation, EntryId, InputEntry, InputSubmissionDraft } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'

import { findAttachment } from './attachments.ts'
import type { Attachment } from './attachments.ts'
import { PROVIDER_ID, userModels } from './models.ts'
import { indexConversation } from './search.ts'
import { participants, runningThreads, setSpeaker, threadFile, updateThread } from './store.ts'
import { db } from './store.ts'
import type { Thread } from './store.ts'
import { notifyUser } from './push.ts'
import { waitingArtifacts } from './artifacts.ts'

type EntryQuery = Parameters<Conversation['entries']>[0]
import { chatRegistry, instructionsFor } from './tools/index.ts'
import { boxOf, findTask, unseenEvents } from './box.ts'
import { submitsDirectly } from './spaces.ts'
import { projectContext } from './tools/box.ts'
import { unseenChat } from './chat.ts'
import { forReader } from './translate.ts'
import { teamGlossary, workspaceOfSpace } from './glossary.ts'
import { companyContext } from './company.ts'
import { rulesContext } from './rules.ts'
import { memoryContext } from './memory.ts'
import { knownUser } from './gateway.ts'

/**
 * One open pi-durable Harness per active conversation. A conversation's file
 * holds its transcript, running tasks, and tool intents, so a restart
 * resumes runs where they stopped; this process only keeps the open ones.
 */

type Runtime = {
  thread: Thread
  harness: Harness
  root: Conversation
  modelIds: Set<string>
  models: Models
  /** Who the gateway bills for this conversation's model calls. */
  billedUser: number
  model: string
  /** What the conversation was last told; undefined after a restart, until its next message. */
  instructions?: string
  running: boolean
  watchers: number
  lastUsed: number
}

const MAX_TURNS = 40
const IDLE_CLOSE_MS = 10 * 60_000

const runtimes = new Map<string, Promise<Runtime>>()
/** Set on shutdown: closing a Harness ends its waits, and its runs stay `running` for recovery. */
let closing = false

function spaceOf(thread: Thread) {
  if (!thread.space_id) return undefined
  const space = db().prepare('SELECT name, goal, workspace_id FROM spaces WHERE id = ?').get(thread.space_id) as
    | { name: string; goal: string; workspace_id: number }
    | undefined
  // Projects: a task in a project under the desk's agent also tells the agent about that project.
  return (
    space && {
      ...space,
      glossary: teamGlossary(space.workspace_id),
      project: projectContext(thread.id, thread.space_id, thread.user_id),
      discussing: !findTask(thread.id),
      direct: submitsDirectly(thread.space_id, boxOf(thread.space_id).definition.template),
    }
  )
}

/**
 * What a conversation is told now: the day, its desk, the company, and what to keep in mind for whoever writes. In a desk others read along, so what
 * only admins may see stays out; an admin's own private conversation has it.
 */
function instructionsNow(thread: Thread): string {
  const team = knownUser(thread.user_id)?.workspace
  const workspaceId = thread.space_id ? workspaceOfSpace(thread.space_id) : team?.status === 1 ? team.id : null
  const company = companyContext(workspaceId, !thread.space_id && team?.role === 'admin')
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000)
  const day = `Today is ${today.toISOString().slice(0, 10)}, ${today.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}, in Vietnam.`
  return [instructionsFor(spaceOf(thread)), company, rulesContext(thread, workspaceId ?? null), memoryContext(thread, workspaceId ?? null), day].filter(Boolean).join('\n\n')
}

/** A conversation opened before a profile, glossary, or date changed, or that someone else now writes in, hears about it with its next message. */
async function refreshInstructions(runtime: Runtime): Promise<void> {
  // Without the starter's access their company is unknown; what the conversation has stays.
  if (!runtime.thread.space_id && !knownUser(runtime.thread.user_id)) return
  const instructions = instructionsNow(runtime.thread)
  if (instructions === runtime.instructions) return
  await runtime.root.configure({ instructions }, ctx)
  runtime.instructions = instructions
}

/** Everyone who should hear about a thread: its starter and whoever wrote in it. */
function audience(thread: Thread): number[] {
  return [...new Set([thread.user_id, ...participants(thread.id).map((person) => person.user_id)])]
}

async function open(thread: Thread): Promise<Runtime> {
  const modelIds = new Set([thread.model])
  const runtime = {
    thread,
    modelIds,
    models: userModels(thread.user_id, modelIds),
    billedUser: thread.user_id,
    model: thread.model,
    running: false,
    watchers: 0,
    lastUsed: Date.now(),
  } as Runtime
  runtime.harness = await Harness.open(
    await openNodeSqliteStorage(threadFile(thread.id)),
    {
      models: () => runtime.models,
      registry: chatRegistry(thread),
    },
    ctx
  )
  runtime.root = await runtime.harness.root(ctx, {
    agent: {
      model: { provider: PROVIDER_ID, modelId: thread.model },
      instructions: instructionsNow(thread),
      maxTurns: MAX_TURNS,
    },
  })
  return runtime
}

export function runtimeFor(thread: Thread): Promise<Runtime> {
  let runtime = runtimes.get(thread.id)
  if (!runtime) {
    runtime = open(thread)
    runtimes.set(thread.id, runtime)
    runtime.catch(() => runtimes.delete(thread.id))
  }
  return runtime.then((value) => {
    value.lastUsed = Date.now()
    return value
  })
}

/** Marks the thread running until its conversation has no live task. */
function track(runtime: Runtime): void {
  if (runtime.running) return
  runtime.running = true
  updateThread(runtime.thread.id, { status: 'running' })
  runtime.root.waitForIdle(ctx).then(
    () => {
      runtime.running = false
      runtime.lastUsed = Date.now()
      updateThread(runtime.thread.id, { status: 'idle' })
      indexConversation(runtime.thread.id)
      if (runtime.watchers === 0) void notifyFinished(runtime)
    },
    (error: unknown) => {
      runtime.running = false
      if (closing) return
      console.error(`agent thread ${runtime.thread.id} failed:`, error)
      updateThread(runtime.thread.id, { status: 'error' })
    }
  )
}

/** Tells the devices of everyone in the thread the task finished, with the start of the answer, or what it waits on. */
async function notifyFinished(runtime: Runtime): Promise<void> {
  try {
    const people = audience(runtime.thread)
    const workspaceId = workspaceOfSpace(runtime.thread.space_id)
    const send = (body: string) =>
      Promise.all(
        people.map((userId) =>
          // Each person reads the push in their language, billed to them as a reader.
          Promise.all([forReader(userId, userId, runtime.thread.title, workspaceId), forReader(userId, userId, body, workspaceId)]).then(([title, text]) =>
            notifyUser(userId, { title, body: text, url: `/ebox/t/${runtime.thread.id}`, tag: runtime.thread.id }, 'done')
          )
        )
      )
    const waiting = waitingArtifacts(runtime.thread.id)[0]
    if (waiting) {
      await send(`❓ ${waiting.title}`)
      return
    }
    const page = await runtime.root.entries({ order: 'descending' } as EntryQuery, 10, undefined, ctx)
    let answer = ''
    for (const entry of page.items) {
      const message = (entry as { kind: string; model?: { role: string; content: unknown }[] }).model?.[0]
      if (entry.kind !== 'pi.assistant' || !Array.isArray(message?.content)) continue
      answer = (message.content as { type: string; text?: string }[])
        .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
        .join('')
        .trim()
      if (answer) break
    }
    await send(Array.from(answer.replace(/\s+/g, ' ')).slice(0, 140).join('') || 'Task finished')
  } catch (error) {
    console.error('agent finish notification failed:', error)
  }
}

async function useModel(runtime: Runtime, model: string): Promise<void> {
  if (model === runtime.model) return
  if (!runtime.modelIds.has(model)) {
    runtime.modelIds.add(model)
    runtime.models = userModels(runtime.billedUser, runtime.modelIds)
  }
  await runtime.root.configure({ model: { provider: PROVIDER_ID, modelId: model } }, ctx)
  runtime.model = model
  updateThread(runtime.thread.id, { model })
}

export type SubmitInput = {
  content: InputSubmissionDraft['content']
  requestId: string
  model?: string
  /** Shown instead of a plain user message: attachments, or an answer to an artifact. */
  entry?: InputEntry
}

/** Bills the conversation's next model calls to `userId`: in a Space, whoever wrote last. */
function billTo(runtime: Runtime, userId: number): void {
  if (runtime.billedUser === userId) return
  runtime.billedUser = userId
  runtime.models = userModels(userId, runtime.modelIds)
}

export async function submit(thread: Thread, input: SubmitInput, authorId = thread.user_id): Promise<void> {
  const runtime = await runtimeFor(thread)
  // What people did in the Box since the agent's last turn reaches it with the next message.
  const boxLines = thread.space_id
    ? [
        ...unseenEvents(thread.id).map((event) => `[Box] ${event.actor_name}: ${event.action}${event.detail ? ` (${event.detail})` : ''}`),
        // What people said to each other since the agent's last turn.
        ...unseenChat(thread.id).map((message) => {
          const files = message.attachments.length > 0 ? ` [files: ${message.attachments.map((file) => file.name).join(', ')}]` : ''
          return `[Chat] ${message.author}${message.badge ? ` (${message.badge})` : ''}: ${message.text}${files}`
        }),
      ]
    : []
  if (boxLines.length > 0) {
    const prefix = `${boxLines.join('\n')}\n\n`
    input = {
      ...input,
      content:
        typeof input.content === 'string'
          ? prefix + input.content
          : input.content.map((part, index) => (index === 0 && part.type === 'text' ? { ...part, text: prefix + part.text } : part)),
    }
  }
  billTo(runtime, authorId)
  setSpeaker(thread.id, authorId)
  if (input.model) await useModel(runtime, input.model)
  await refreshInstructions(runtime)
  await runtime.root.submit(
    {
      type: 'input',
      content: input.content,
      requestId: input.requestId,
      // In a Space several people write at once: a message waits for the
      // current run instead of redirecting someone else's request.
      whenBusy: thread.space_id ? 'followUp' : 'steer',
      entry: input.entry,
    },
    ctx
  )
  track(runtime)
}

/** Runs the conversation again from its last unanswered message, billed to whoever asks. */
export async function retry(thread: Thread, userId: number): Promise<void> {
  const runtime = await runtimeFor(thread)
  billTo(runtime, userId)
  await runtime.root.submit({ type: 'continue' }, ctx)
  track(runtime)
}

export async function stop(thread: Thread): Promise<void> {
  const runtime = await runtimeFor(thread)
  await runtime.root.abort(ctx)
}

/** Starts watching; the caller must call the returned release when done. */
export async function watch(thread: Thread, signal: AbortSignal) {
  const runtime = await runtimeFor(thread)
  runtime.watchers += 1
  const handle = await runtime.root.watch(ctx)
  signal.addEventListener('abort', () => void handle.stop(), { once: true })
  const release = () => {
    runtime.watchers -= 1
    runtime.lastUsed = Date.now()
  }
  return { handle, release }
}

export async function entriesBefore(thread: Thread, before: number, limit: number) {
  const runtime = await runtimeFor(thread)
  const page = await runtime.root.entries(
    { maxEntryId: before - 1, order: 'descending' } as EntryQuery,
    limit,
    undefined,
    ctx
  )
  return [...page.items].reverse()
}

/** Tools whose results name files without carrying what is in them. */
const NAMES_ONLY = new Set(['withdraw_file', 'prepare_request', 'submit_request', 'get_task', 'list_files', 'list_tasks', 'list_my_tasks'])

/**
 * Takes a file's content out of what the model reads of a conversation: the message that carried it, the
 * results of tools that read it, and any summary written while it was there, which cannot be told apart.
 * Entries themselves never change; the transcript shows the file as taken back.
 */
export async function redact(thread: Thread, file: Attachment, by: string): Promise<void> {
  const runtime = await runtimeFor(thread)
  const edits: ContextEdit[] = []
  const replace = (target: EntryId, message: object, content: unknown[]) => edits.push({ target, action: 'replace', messages: [{ ...message, content } as Message] })
  let first = Number.MAX_SAFE_INTEGER
  const entries: Awaited<ReturnType<typeof entriesBefore>> = []
  for (let before = Number.MAX_SAFE_INTEGER; ; before = entries[0]!.id) {
    const page = await entriesBefore(thread, before, 100)
    if (page.length === 0) break
    entries.unshift(...page)
  }
  for (const entry of entries) {
    const message = entry.model?.[0] as { role: string; content: unknown; toolName?: string } | undefined
    if (!message) continue
    const sent = ((entry.data as { attachments?: { id: string; name: string }[] } | undefined)?.attachments ?? [])
    if (sent.some((item) => item.id === file.id) && Array.isArray(message.content)) {
      first = Math.min(first, entry.id)
      // The message's text comes first, then one part per attachment in order. An edit replaces an earlier one,
      // so files taken back before stay out too.
      const content = message.content.map((part: unknown, index) => {
        const item = sent[index - 1]
        const gone = item && (item.id === file.id || findAttachment(item.id)?.withdrawn_at != null)
        return gone ? { type: 'text', text: `[The file ${JSON.stringify(item.name)} was withdrawn.]` } : part
      })
      replace(entry.id, message, content)
    } else if (message.role === 'toolResult' && entry.id > first && !NAMES_ONLY.has(message.toolName ?? '') && JSON.stringify(message.content).includes(JSON.stringify(file.name).slice(1, -1))) {
      replace(entry.id, message, [{ type: 'text', text: `[This result used ${JSON.stringify(file.name)}, which was withdrawn.]` }])
    } else if (entry.kind === 'pi.compaction' && entry.id > first) {
      replace(entry.id, message, [{ type: 'text', text: '[The earlier part of this conversation was left out because a file in it was withdrawn. Ask when something from it is needed.]' }])
    }
  }
  const note = `[Files] ${by} withdrew ${JSON.stringify(file.name)}. Do not use, cite, or repeat what it said, including in your earlier replies.`
  await runtime.root.submit(
    {
      type: 'write',
      entry: {
        kind: 'boxai.withdrawn',
        data: { id: file.id, name: file.name, by },
        model: [{ role: 'user', content: note, timestamp: Date.now() }],
        edits,
      },
    },
    ctx
  )
}

/** Waits until the conversation has nothing left to do and returns its last answer, or why it has none. */
export async function finalAnswer(thread: Thread): Promise<{ text: string; error: string | null }> {
  const runtime = await runtimeFor(thread)
  // Whoever waits hears the answer, so no push tells them it is there.
  runtime.watchers += 1
  try {
    await runtime.root.waitForIdle(ctx)
  } finally {
    runtime.watchers -= 1
  }
  for (const entry of (await entriesBefore(thread, Number.MAX_SAFE_INTEGER, 10)).reverse()) {
    const message = entry.model?.[0]
    if (message?.role !== 'assistant') continue
    if (message.stopReason === 'error') return { text: '', error: message.errorMessage ?? 'failed' }
    const text = message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n').trim()
    if (text) return { text, error: null }
  }
  return { text: '', error: null }
}

export async function closeThread(thread: Thread): Promise<void> {
  const runtime = runtimes.get(thread.id)
  if (!runtime) return
  runtimes.delete(thread.id)
  const value = await runtime
  await value.root.abort(ctx).catch(() => undefined)
  await value.harness.close(ctx)
}

/** Resumes conversations that were running when the process stopped. */
export async function recover(): Promise<void> {
  for (const thread of runningThreads()) {
    try {
      const runtime = await runtimeFor(thread)
      runtime.harness.resume()
      track(runtime)
      console.log(`agent resumed thread ${thread.id}`)
    } catch (error) {
      console.error(`agent could not resume thread ${thread.id}:`, error)
      updateThread(thread.id, { status: 'error' })
    }
  }
}

setInterval(async () => {
  const now = Date.now()
  for (const [id, pending] of runtimes) {
    const runtime = await pending.catch(() => undefined)
    if (!runtime || runtime.running || runtime.watchers > 0) continue
    if (now - runtime.lastUsed < IDLE_CLOSE_MS) continue
    runtimes.delete(id)
    await runtime.harness.close(ctx).catch(() => undefined)
  }
}, 60_000).unref()

export async function closeAll(): Promise<void> {
  closing = true
  const all = [...runtimes.values()]
  runtimes.clear()
  for (const pending of all) {
    const runtime = await pending.catch(() => undefined)
    await runtime?.harness.close(ctx).catch(() => undefined)
  }
}
