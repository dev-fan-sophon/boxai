import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context'
import type { Models } from '@earendil-works/pi-ai'
import { Harness } from '@earendil-works/pi-durable'
import type { Conversation, InputEntry, InputSubmissionDraft } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'

import { PROVIDER_ID, userModels } from './models.ts'
import { runningThreads, threadFile, updateThread } from './store.ts'
import type { Thread } from './store.ts'
import { notifyUser } from './push.ts'
import { waitingArtifacts } from './artifacts.ts'

type EntryQuery = Parameters<Conversation['entries']>[0]
import { chatRegistry, INSTRUCTIONS } from './tools/index.ts'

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
  model: string
  running: boolean
  watchers: number
  lastUsed: number
}

const MAX_TURNS = 40
const IDLE_CLOSE_MS = 10 * 60_000

const runtimes = new Map<string, Promise<Runtime>>()
/** Set on shutdown: closing a Harness ends its waits, and its runs stay `running` for recovery. */
let closing = false

async function open(thread: Thread): Promise<Runtime> {
  const modelIds = new Set([thread.model])
  const runtime = {
    thread,
    modelIds,
    models: userModels(thread.user_id, modelIds),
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
      instructions: INSTRUCTIONS,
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

/** Tells the user's devices the task finished, with the start of the answer, or what it waits on. */
async function notifyFinished(runtime: Runtime): Promise<void> {
  try {
    const waiting = waitingArtifacts(runtime.thread.id)[0]
    if (waiting) {
      await notifyUser(runtime.thread.user_id, {
        title: runtime.thread.title,
        body: `❓ ${waiting.title}`,
        url: `/agent/t/${runtime.thread.id}`,
        tag: runtime.thread.id,
      })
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
    await notifyUser(runtime.thread.user_id, {
      title: runtime.thread.title,
      body: Array.from(answer.replace(/\s+/g, ' ')).slice(0, 140).join('') || 'Task finished',
      url: `/agent/t/${runtime.thread.id}`,
      tag: runtime.thread.id,
    })
  } catch (error) {
    console.error('agent finish notification failed:', error)
  }
}

async function useModel(runtime: Runtime, model: string): Promise<void> {
  if (model === runtime.model) return
  if (!runtime.modelIds.has(model)) {
    runtime.modelIds.add(model)
    runtime.models = userModels(runtime.thread.user_id, runtime.modelIds)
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

export async function submit(thread: Thread, input: SubmitInput): Promise<void> {
  const runtime = await runtimeFor(thread)
  if (input.model) await useModel(runtime, input.model)
  await runtime.root.submit(
    {
      type: 'input',
      content: input.content,
      requestId: input.requestId,
      whenBusy: 'steer',
      entry: input.entry,
    },
    ctx
  )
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
