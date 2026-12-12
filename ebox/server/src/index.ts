import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import type { ConversationView } from '@earendil-works/pi-durable'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'

import { sessionAuth } from './auth.ts'
import { agentModels } from './catalog.ts'
import type { AuthEnv } from './auth.ts'
import { assertConfig, config } from './config.ts'
import { closeAll, closeThread, entriesBefore, recover, stop, submit, watch } from './runtime.ts'
import type { SubmitInput } from './runtime.ts'
import {
  ArtifactProblem,
  artifactVersions,
  listArtifacts,
  readArtifact,
  respondToArtifact,
} from './artifacts.ts'
import {
  addAttachment,
  attachmentBytes,
  attachmentContent,
  failInterrupted,
  findAttachment,
  getAttachment,
  isImage,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_BYTES,
  sharedWith,
  shareWithThread,
  viewOf,
} from './attachments.ts'
import type { Attachment } from './attachments.ts'
import { acceptsImages } from './catalog.ts'
import { nameThread } from './title.ts'
import {
  addParticipant,
  createThread,
  db,
  deletePushSubscription,
  deleteThread,
  findThread,
  listThreads,
  participants,
  savePushSubscription,
  updateThread,
} from './store.ts'
import type { PushSubscriptionJson, Thread } from './store.ts'
import {
  archiveSpace,
  archivedSpaces,
  restoreSpace,
  canDeleteThread,
  canManage,
  canWrite,
  createSpace,
  getSpace,
  listSpaces,
  SpaceProblem,
  spaceManagers,
  spaceMembers,
  spacePeople,
  spaceRole,
  setSpacePerson,
  spaceThreads,
  threadFor,
  touchSpace,
  updateSpace,
} from './spaces.ts'
import type { Space, SpaceInput } from './spaces.ts'
import {
  addSpaceFile,
  decideSupersede,
  deleteSpaceFile,
  fileVersions,
  getSpaceFile,
  listSpaceFiles,
  migrateSpaceIndex,
  pendingSupersessions,
  reactivate,
  recentFileVersions,
  replacementCandidates,
  searchSpaceFiles,
  setEffectiveFrom,
  spaceFileAttachment,
  summarizeMissing,
  supersede,
} from './space-files.ts'
import type { GatewayUser } from './gateway.ts'
import { findTemplate, templateList } from './templates.ts'
import { waitingArtifacts } from './artifacts.ts'
import {
  acceptSuggestion,
  act,
  allowedActions,
  backfillTasks,
  boxDraft,
  boxHistory,
  boxOf,
  BoxProblem,
  boxRoles,
  rolesIn,
  canEditTask,
  fieldsOpen,
  canSeeTask,
  confirmDraft,
  decideBox,
  draftBox,
  decideKnowledge,
  dismissSuggestion,
  DRAFT,
  dueDate,
  dueReminders,
  editTask,
  findTask,
  pendingKnowledge,
  setBoxRoles,
  spaceTasks,
  parseDue,
  startTask,
  taskAudience,
  taskEvents,
} from './box.ts'
import type { Task } from './box.ts'
import { notifyUser } from './push.ts'
import { actAsHeaders, teamMembers } from './gateway.ts'
import { addChat, callsAgent, mentionedHandles, onChat, threadChat } from './chat.ts'
import { GlossaryProblem, setGlossary, teamGlossary, workspaceOfSpace } from './glossary.ts'
import { isLanguage, prefsOf, setPrefs } from './prefs.ts'
import { forReader, MAX_TEXT_CHARS, MAX_TEXTS, translateTexts } from './translate.ts'
import type { ChatAttachment } from './chat.ts'
import { memberTeamRoles, PRESET_ROLES, RoleProblem, setMemberTeamRoles, setTeamRoles, teamRoleHolders, teamRoles } from './roles.ts'

assertConfig()

const MAX_MESSAGE_CHARS = 100_000
const MODEL_ID = /^[\w.:/@+-]{1,128}$/
const REQUEST_ID = /^[\w-]{8,64}$/

type Input = SubmitInput & { text: string; mentions?: unknown }

/**
 * Reads a message: its text and the IDs of ready attachments it carries. A
 * message with attachments is placed as a `boxai.user` entry that records
 * them, so the transcript shows chips instead of the documents' text.
 */
async function readInput(c: Context<AuthEnv>): Promise<Input | string> {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return 'invalid request body'
  const text = typeof body.content === 'string' ? body.content.trim() : ''
  const ids = Array.isArray(body.attachments) ? body.attachments : []
  if (!text && ids.length === 0) return 'message is empty'
  if (text.length > MAX_MESSAGE_CHARS) return 'message is too long'
  if (ids.length > MAX_ATTACHMENTS) return 'too many attachments'
  const model = typeof body.model === 'string' ? body.model : undefined
  if (model !== undefined && !MODEL_ID.test(model)) return 'invalid model'
  const requestId = typeof body.requestId === 'string' ? body.requestId : ''
  if (!REQUEST_ID.test(requestId)) return 'invalid request id'
  const mentions = body.mentions
  if (ids.length === 0) return { text, content: text, model, requestId, mentions }
  const attachments: Attachment[] = []
  for (const id of ids) {
    const attachment = typeof id === 'string' ? getAttachment(c.get('user').id, id) : undefined
    if (!attachment) return 'attachment not found'
    if (attachment.status !== 'ready') return `${attachment.name} is not ready`
    attachments.push(attachment)
  }
  return {
    text,
    content: [{ type: 'text', text: text || 'See the attachments.' }, ...(await attachmentContent(attachments))],
    model,
    requestId,
    mentions,
    entry: { kind: 'boxai.user', data: { text, attachments: attachments.map(viewOf) } },
  }
}

/** Refuses images for a model whose metadata says it reads only text. */
async function checkImages(input: Input, model: string): Promise<string | undefined> {
  const data = input.entry?.data as { attachments?: { mime: string }[] } | undefined
  if (!data?.attachments?.some((attachment) => isImage(attachment.mime))) return undefined
  return (await acceptsImages(model)) ? undefined : 'this model cannot read images; choose another model'
}

/** What a client renders: the transcript window without system entries, and the live and usage documents. */
function clientView(view: ConversationView) {
  return {
    before: view.before ?? null,
    entries: view.entries.filter((entry) => entry.kind !== 'pi.system'),
    live: view.docs['pi.live'] ?? {},
    usage: view.docs['pi.usage'] ?? null,
  }
}


/** What a client gets for a thread: who may delete it, and its Space for the header. */
function threadView(user: GatewayUser, thread: Thread) {
  let space: { id: string; name: string } | null = null
  if (thread.space_id) {
    try {
      const found = getSpace(user, thread.space_id)
      space = { id: found.id, name: found.name }
    } catch {
      space = null
    }
  }
  return { ...thread, space, can_delete: canDeleteThread(user, thread), read_only: space !== null && readOnly(user, thread) }
}

/**
 * In a Space several people write in one thread: each message is recorded
 * with its author, and the model reads who said it.
 */
function signed(input: Input, user: GatewayUser, badge: string): Input {
  const author = user.username
  const tag = `[From ${author}${badge ? ` (${badge})` : ''}] `
  const content =
    typeof input.content === 'string'
      ? tag + input.content
      : input.content.map((part, index) => (index === 0 && part.type === 'text' ? { ...part, text: tag + part.text } : part))
  const data = (input.entry?.data ?? { text: input.text, attachments: [] }) as Record<string, unknown>
  return { ...input, content, entry: { kind: 'boxai.user', data: { ...data, author, author_id: user.id, badge } } }
}

const attachmentIds = (input: Input) =>
  ((input.entry?.data as { attachments?: { id: string }[] } | undefined)?.attachments ?? []).map((item) => item.id)

/** Who someone is in a Space, such as "manager · Accounting": their Space role and the roles they play there. */
function badgeOf(user: GatewayUser, space: Space): string {
  const labels = new Map([...teamRoles(space.workspace_id), ...boxOf(space.id).definition.roles].map((role) => [role.id, role.label]))
  const roles = rolesIn(space, user.id).map((id) => labels.get(id) ?? id)
  return [...new Set([spaceRole(user, space) ?? '', ...roles])].filter(Boolean).join(' · ')
}

/** Submits a user's message, recording them as a participant of a Space thread. */
async function submitAs(user: GatewayUser, thread: Thread, input: Input): Promise<void> {
  if (!thread.space_id) return submit(thread, input)
  shareWithThread(thread.id, attachmentIds(input))
  addParticipant(thread.id, user.id, user.username)
  touchSpace(thread.space_id)
  return submit(thread, signed(input, user, badgeOf(user, getSpace(user, thread.space_id))), user.id)
}

/**
 * The people a Space message mentions, who join the task and get a push.
 * Mentions must be team members who can see the Space.
 */
async function mention(c: Context<AuthEnv>, thread: Thread, space: Space, input: Input, body: string): Promise<number[]> {
  const user = c.get('user')
  const wanted = new Set(Array.isArray(input.mentions) ? input.mentions.map(Number).filter((id) => Number.isSafeInteger(id) && id !== user.id) : [])
  // A mention typed by hand counts as much as one picked from the list.
  const typed = mentionedHandles(input.text)
  if (wanted.size === 0 && typed.size === 0) return []
  const team = await teamMembers(c.req.header('cookie') ?? '', user.id)
  const people = new Set(spacePeople(space.id).map((person) => person.user_id))
  const mentioned = team
    .filter((member) => member.user_id !== user.id && (wanted.has(member.user_id) || typed.has(member.username.toLowerCase())))
    .filter((member) => space.visibility === 'workspace' || people.has(member.user_id) || member.user_id === space.created_by)
  for (const person of mentioned) {
    addParticipant(thread.id, person.user_id, person.username)
    void forReader(person.user_id, person.user_id, body, space.workspace_id).then((text) =>
      notifyUser(person.user_id, { title: `${user.username} · ${thread.title}`, body: text, url: `/ebox/t/${thread.id}`, tag: `${thread.id}-chat` }, 'mention')
    )
  }
  return mentioned.map((person) => person.user_id)
}

/** Posts chat between people in a Space task; the agent reads it when someone next calls it. */
async function postChat(c: Context<AuthEnv>, thread: Thread & { space_id: string }, input: Input) {
  const user = c.get('user')
  const space = getSpace(user, thread.space_id)
  const last = await entriesBefore(thread, Number.MAX_SAFE_INTEGER, 1)
  const attachments = ((input.entry?.data as { attachments?: ChatAttachment[] } | undefined)?.attachments ?? []).map(
    ({ id, name, mime, size }) => ({ id, name, mime, size })
  )
  addParticipant(thread.id, user.id, user.username)
  touchSpace(space.id)
  shareWithThread(thread.id, attachmentIds(input))
  const body = Array.from(input.text || attachments.map((file) => file.name).join(', ')).slice(0, 140).join('')
  return addChat({
    thread_id: thread.id,
    user_id: user.id,
    author: user.username,
    badge: badgeOf(user, space),
    text: input.text,
    attachments,
    mentions: await mention(c, thread, space, input, body),
    after_entry: last.at(-1)?.id ?? 0,
  })
}

function spaceError(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
  throw error
}

/**
 * A thread the user may open: threadFor's rule, plus a Box that keeps tasks
 * private (`own`) hides other people's tasks from members.
 */
function visibleThread(user: GatewayUser, id: string): Thread | undefined {
  const thread = threadFor(user, id)
  if (!thread?.space_id) return thread
  const task = findTask(thread.id)
  if (!task) return thread
  return canSeeTask(user, getSpace(user, thread.space_id), task) ? thread : undefined
}

/** Viewers read a Space's tasks but do not write in them. */
function readOnly(user: GatewayUser, thread: Thread): boolean {
  return thread.space_id !== null && !canWrite(user, getSpace(user, thread.space_id))
}

/** What a Box shows of a task, with the actions the viewer may take on it. */
function taskView(user: GatewayUser, space: Space, task: Task) {
  const definition = boxOf(space.id).definition
  const actions = allowedActions(user, space, task, definition)
  const suggestion = task.suggestion
  // Accepting applies the suggestion with the reader's own rights, so offer it only to someone who holds them.
  const changes = suggestion && (suggestion.due_date !== undefined || suggestion.fields || suggestion.assignee)
  const mayAct = !suggestion?.action || actions.some((action) => action.id === suggestion.action)
  const mayChange = !changes || (canEditTask(user, space, task) && (!suggestion.fields || fieldsOpen(definition, task)))
  // Someone who may make the changes but not the action, such as a requester, accepts the changes alone.
  const canAccept = !!suggestion && mayChange && (mayAct || !!changes)
  return {
    ...task,
    due_date: dueDate(task.due_at),
    overdue: task.due_at !== null && task.due_at < Date.now() && !boxOf(space.id).definition.stages.find((stage) => stage.id === task.stage)?.final && task.stage !== DRAFT,
    actions: actions.map((action) => ({ id: action.id, label: action.label, note: action.note === true })),
    can_edit: canEditTask(user, space, task),
    can_accept: canAccept,
    accepts_changes_only: canAccept && !mayAct,
    fields_open: fieldsOpen(definition, task),
  }
}

/** Tells a task's people what someone did in the Box, except the one who did it. */
function announce(task: Task, who: GatewayUser, body: string): void {
  const workspaceId = workspaceOfSpace(task.space_id)
  for (const userId of taskAudience(task)) {
    if (userId === who.id) continue
    void Promise.all([forReader(userId, userId, task.title, workspaceId), forReader(userId, userId, body, workspaceId)]).then(([title, text]) =>
      notifyUser(userId, { title: `#${task.number} ${title}`, body: `${who.username}: ${text}`, url: `/ebox/t/${task.thread_id}`, tag: `${task.thread_id}-box` }, 'box')
    )
  }
}

function boxError(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof BoxProblem) return c.json({ success: false, message: error.message }, error.status)
  if (error instanceof RoleProblem) return c.json({ success: false, message: error.message }, error.status)
  if (error instanceof GlossaryProblem) return c.json({ success: false, message: error.message }, error.status)
  return spaceError(c, error)
}

/** A Space's task card: who started it, its state, and whether it waits on someone. */
function taskCard(thread: Thread) {
  const people = participants(thread.id)
  const task = findTask(thread.id)
  return {
    number: task?.number ?? null,
    stage: task?.stage ?? null,
    stage_label: task && thread.space_id ? (boxOf(thread.space_id).definition.stages.find((stage) => stage.id === task.stage)?.label ?? task.stage) : null,
    assignee_name: task?.assignee_name ?? null,
    due_date: dueDate(task?.due_at ?? null),
    id: thread.id,
    title: thread.title,
    status: thread.status,
    model: thread.model,
    started_by: people.find((person) => person.user_id === thread.user_id)?.username ?? people[0]?.username ?? '',
    people: people.map((person) => person.username),
    waiting: waitingArtifacts(thread.id).map((record) => record.title),
    created_at: thread.created_at,
    updated_at: thread.updated_at,
  }
}

function spaceView(user: GatewayUser, space: Space) {
  return { ...space, can_manage: canManage(user, space), role: spaceRole(user, space), members: spaceMembers(space.id) }
}

const api = new Hono<AuthEnv>()

api.use('*', sessionAuth)
// Answers before the pilot gate: someone opening a team's invite link needs
// to know who they are signed in as, and whether they can use Ebox yet.
api.get('/me', (c) => {
  const user = c.get('user')
  return c.json({
    success: true,
    data: {
      id: user.id,
      username: user.username,
      allowed: user.agent_allowed ?? user.role >= 10,
      // Without a team, Ebox access comes from the allowlist, which is also
      // what the gateway requires to create one.
      can_create_workspace: !user.workspace && (user.agent_allowed ?? user.role >= 10),
      workspace: user.workspace ?? null,
      prefs: prefsOf(user.id),
    },
  })
})

/** Any of the reader's preferences; fields left out keep their value. */
api.put('/me/prefs', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ success: false, message: 'invalid preferences' }, 400)
  if ('lang' in body && !isLanguage(body.lang)) return c.json({ success: false, message: 'invalid language' }, 400)
  return c.json({ success: true, data: setPrefs(c.get('user').id, body) })
})
api.use('*', async (c, next) => {
  const user = c.get('user')
  // A gateway older than the agent allowlist does not send agent_allowed: admins only.
  if (user.agent_allowed ?? user.role >= 10) return next()
  return c.json({ success: false, message: 'ebox pilot access required' }, 403)
})

api.get('/models', async (c) => {
  return c.json({ success: true, data: await agentModels(c.req.header('cookie') ?? '', c.get('user').id) })
})

api.get('/push/key', (c) => {
  return c.json({ success: true, data: { publicKey: config.vapidPublicKey } })
})

api.post('/push/subscriptions', async (c) => {
  const body = (await c.req.json().catch(() => null)) as PushSubscriptionJson | null
  const valid =
    typeof body?.endpoint === 'string' &&
    body.endpoint.startsWith('https://') &&
    body.endpoint.length < 2048 &&
    typeof body.keys?.p256dh === 'string' &&
    typeof body.keys?.auth === 'string'
  if (!valid) return c.json({ success: false, message: 'invalid subscription' }, 400)
  savePushSubscription(c.get('user').id, {
    endpoint: body.endpoint,
    keys: { p256dh: body.keys.p256dh, auth: body.keys.auth },
  })
  return c.json({ success: true })
})

/** One push to the caller's own devices, so they can see notifications arrive. Quiet hours and switches do not apply. */
api.post('/push/test', async (c) => {
  const user = c.get('user')
  const sent = await notifyUser(user.id, { title: 'Ebox', body: c.req.query('body')?.slice(0, 140) || 'Notifications work.', url: '/ebox/settings', tag: 'test' })
  return c.json({ success: true, data: { devices: sent } })
})

api.delete('/push/subscriptions', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { endpoint?: unknown } | null
  if (typeof body?.endpoint !== 'string') return c.json({ success: false, message: 'invalid subscription' }, 400)
  deletePushSubscription(body.endpoint, c.get('user').id)
  return c.json({ success: true })
})

/**
 * Texts in the reader's language: null where a text is already in it. New
 * translations are billed to the reader, through the gateway like any call.
 */
api.post('/translate', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { texts?: unknown; lang?: unknown } | null
  const texts = body?.texts
  if (!isLanguage(body?.lang)) return c.json({ success: false, message: 'invalid language' }, 400)
  if (!Array.isArray(texts) || texts.length > MAX_TEXTS || !texts.every((text) => typeof text === 'string' && text.length <= MAX_TEXT_CHARS)) {
    return c.json({ success: false, message: `send at most ${MAX_TEXTS} texts of at most ${MAX_TEXT_CHARS} characters` }, 400)
  }
  // Texts whose batch failed are listed in `failed`; the rest still come back.
  return c.json({ success: true, data: await translateTexts(c.get('user').id, texts as string[], body.lang, c.get('user').workspace?.id ?? null) })
})

api.get('/threads', (c) => {
  return c.json({ success: true, data: listThreads(c.get('user').id, 200) })
})

api.post('/threads', async (c) => {
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  if (!input.model) return c.json({ success: false, message: 'model is required' }, 400)
  const refused = await checkImages(input, input.model)
  if (refused) return c.json({ success: false, message: refused }, 400)
  const names = (input.entry?.data as { attachments?: { name: string }[] } | undefined)?.attachments
  const title = Array.from((input.text || names?.[0]?.name || '').replace(/\s+/g, ' ')).slice(0, 80).join('')
  const thread = createThread(c.get('user').id, title, input.model)
  await submit(thread, input)
  void nameThread(thread, input.text || names?.map((file) => file.name).join(', ') || '')
  return c.json({ success: true, data: threadView(c.get('user'), findThread(thread.id)!) })
})

api.get('/threads/:id', (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: threadView(c.get('user'), thread) })
})

api.patch('/threads/:id', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (!canDeleteThread(c.get('user'), thread)) return c.json({ success: false, message: 'only who started this task can rename it' }, 403)
  const body = (await c.req.json().catch(() => null)) as { title?: unknown } | null
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : ''
  if (!title) return c.json({ success: false, message: 'title is empty' }, 400)
  updateThread(thread.id, { title })
  return c.json({ success: true, data: threadView(c.get('user'), findThread(thread.id)!) })
})

api.delete('/threads/:id', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (!canDeleteThread(c.get('user'), thread)) return c.json({ success: false, message: 'only who started this task can delete it' }, 403)
  deleteThread(thread.id)
  await closeThread(thread)
  return c.json({ success: true })
})

api.post('/threads/:id/messages', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (readOnly(c.get('user'), thread)) return c.json({ success: false, message: 'you can only view this space' }, 403)
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  // In a Space, only a message that calls @ebox reaches the agent; the rest is chat between people.
  if (thread.space_id && !callsAgent(input.text)) {
    const chat = await postChat(c, { ...thread, space_id: thread.space_id }, input)
    return c.json({ success: true, data: { chat } })
  }
  const refused = await checkImages(input, input.model ?? thread.model)
  if (refused) return c.json({ success: false, message: refused }, 400)
  await submitAs(c.get('user'), thread, input)
  if (thread.space_id) await mention(c, thread, getSpace(c.get('user'), thread.space_id), input, Array.from(input.text).slice(0, 140).join(''))
  return c.json({ success: true })
})

api.post('/uploads', async (c) => {
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size === 0) return c.json({ success: false, message: 'no file' }, 400)
  if (file.size > MAX_UPLOAD_BYTES) return c.json({ success: false, message: 'file is larger than 20 MB' }, 413)
  if (isImage(file.type) && file.size > MAX_IMAGE_BYTES) {
    return c.json({ success: false, message: 'image is larger than 8 MB' }, 413)
  }
  try {
    return c.json({ success: true, data: viewOf(await addAttachment(c.get('user'), file)) })
  } catch (error) {
    console.error('agent upload failed:', error)
    return c.json({ success: false, message: error instanceof Error ? error.message : 'upload failed' }, 502)
  }
})

api.get('/uploads/:id', (c) => {
  const attachment = getAttachment(c.get('user').id, c.req.param('id'))
  if (!attachment) return c.json({ success: false, message: 'attachment not found' }, 404)
  return c.json({ success: true, data: viewOf(attachment) })
})

/**
 * An attachment the caller may open: their own, or one sent in a Space task
 * they can see (`thread`). Messages sent before tasks recorded their
 * attachments are checked against the task's entries once, then recorded.
 */
async function readableAttachment(c: Context<AuthEnv>, id: string) {
  const user = c.get('user')
  const own = getAttachment(user.id, id)
  if (own) return own
  const thread = visibleThread(user, c.req.query('thread') ?? '')
  if (!thread?.space_id) return undefined
  const attachment = findAttachment(id)
  if (!attachment) return undefined
  if (sharedWith(id, thread.id)) return attachment
  const inChat = threadChat(thread.id).some((message) => message.attachments.some((item) => item.id === id))
  let inEntries = false
  for (let before = Number.MAX_SAFE_INTEGER, pages = 0; !inChat && !inEntries && pages < 20; pages += 1) {
    const page = await entriesBefore(thread, before, 50)
    if (page.length === 0) break
    inEntries = page.some((entry) => JSON.stringify((entry as { data?: unknown }).data ?? null).includes(id))
    before = page[0]!.id
  }
  if (!inChat && !inEntries) return undefined
  shareWithThread(thread.id, [id])
  return attachment
}

api.get('/uploads/:id/content', async (c) => {
  const attachment = await readableAttachment(c, c.req.param('id'))
  if (!attachment) return c.json({ success: false, message: 'attachment not found' }, 404)
  const bytes = await attachmentBytes(attachment)
  // Only images render inline; anything else downloads, so an HTML upload never runs here.
  const inline = isImage(attachment.mime)
  return c.body(Buffer.from(bytes), 200, {
    'Content-Type': inline ? attachment.mime : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=86400',
  })
})

/**
 * A file Ebox generated in a task. It is stored as the task owner's asset, so
 * everyone who can see the task reads it through here, and only files a tool
 * result in this task produced.
 */
api.get('/threads/:id/assets/:assetId/content', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  const assetId = Number(c.req.param('assetId'))
  if (!thread || !Number.isSafeInteger(assetId) || assetId < 1) return c.json({ success: false, message: 'file not found' }, 404)
  let produced = false
  for (let before = Number.MAX_SAFE_INTEGER, pages = 0; !produced && pages < 40; pages += 1) {
    const page = await entriesBefore(thread, before, 50)
    if (page.length === 0) break
    produced = page.some((entry) => {
      const message = entry.model?.[0] as { role?: string; details?: { assets?: { asset_id?: unknown }[] } } | undefined
      return message?.role === 'toolResult' && (message.details?.assets ?? []).some((asset) => asset.asset_id === assetId)
    })
    before = page[0]!.id
  }
  if (!produced) return c.json({ success: false, message: 'file not found' }, 404)
  const upstream = await fetch(`${config.gatewayBaseUrl}/api/internal/playground/assets/${assetId}/content?download=${c.req.query('download') === '1' ? 1 : 0}`, {
    headers: actAsHeaders(thread.user_id),
  })
  if (!upstream.ok || !upstream.body) return c.json({ success: false, message: 'file not found' }, 404)
  const headers = new Headers({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' })
  for (const name of ['Content-Type', 'Content-Length', 'Content-Disposition']) {
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  return new Response(upstream.body, { status: 200, headers })
})

api.get('/threads/:id/artifacts', (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: listArtifacts(thread.id) })
})

api.get('/threads/:id/artifacts/:name', (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  const version = Number(c.req.query('version')) || undefined
  const found = readArtifact(thread.id, c.req.param('name'), version)
  if (!found) return c.json({ success: false, message: 'artifact not found' }, 404)
  const versions = artifactVersions(thread.id, found.record.name).map((record) => ({
    version: record.version,
    state: record.state,
    updated_at: record.updated_at,
  }))
  return c.json({ success: true, data: { ...found.record, html: found.html, versions } })
})

api.post('/threads/:id/artifacts/:name/responses', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (readOnly(c.get('user'), thread)) return c.json({ success: false, message: 'you can only view this space' }, 403)
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
  if (!body || !REQUEST_ID.test(requestId)) return c.json({ success: false, message: 'invalid request' }, 400)
  let answered: ReturnType<typeof respondToArtifact>
  try {
    answered = respondToArtifact(thread.id, c.req.param('name'), {
      version: Number(body.version),
      values: (body.values && typeof body.values === 'object' ? body.values : {}) as Record<string, unknown>,
      comments: body.comments,
      action: body.action,
      by: { id: c.get('user').id, name: c.get('user').username },
    })
  } catch (error) {
    if (error instanceof ArtifactProblem) return c.json({ success: false, message: error.message }, 409)
    throw error
  }
  const { record, summary, message } = answered
  if (thread.space_id) addParticipant(thread.id, c.get('user').id, c.get('user').username)
  await submit(
    thread,
    {
      content: message,
      requestId,
      entry: {
        kind: 'boxai.answer',
        data: { name: record.name, version: record.version, title: record.title, summary, author_id: c.get('user').id, author: c.get('user').username },
      },
    },
    c.get('user').id
  )
  return c.json({ success: true, data: record })
})

api.post('/threads/:id/stop', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (readOnly(c.get('user'), thread)) return c.json({ success: false, message: 'you can only view this space' }, 403)
  await stop(thread)
  return c.json({ success: true })
})

api.get('/threads/:id/entries', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  const before = Number(c.req.query('before'))
  if (!Number.isSafeInteger(before) || before < 1) {
    return c.json({ success: false, message: 'invalid cursor' }, 400)
  }
  const entries = await entriesBefore(thread, before, 50)
  return c.json({
    success: true,
    data: entries.filter((entry) => entry.kind !== 'pi.system'),
  })
})

api.get('/threads/:id/events', async (c) => {
  const thread = visibleThread(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  c.header('X-Accel-Buffering', 'no')
  return streamSSE(c, async (stream) => {
    const aborted = new AbortController()
    stream.onAbort(() => aborted.abort())
    const { handle, release } = await watch(thread, aborted.signal)
    const unsubscribe = onChat(thread.id, (message) => void stream.writeSSE({ event: 'chat', data: JSON.stringify([message]) }))
    try {
      await stream.writeSSE({ event: 'view', data: JSON.stringify(clientView(handle.value)) })
      if (thread.space_id) await stream.writeSSE({ event: 'chat', data: JSON.stringify(threadChat(thread.id)) })
      handle.start(async (call) => {
        if (call.kind !== 'value') return
        await stream.writeSSE({ event: 'view', data: JSON.stringify(clientView(call.value)) })
      })
      const heartbeat = setInterval(() => void stream.write(': ping\n\n'), 15_000)
      await handle.closed
      clearInterval(heartbeat)
    } finally {
      unsubscribe()
      release()
    }
  })
})

/** The team's glossary, which translation, the agent, and summaries all follow; admins edit it. */
api.get('/team/glossary', (c) => {
  const workspace = c.get('user').workspace
  if (!workspace || workspace.status !== 1) return c.json({ success: false, message: 'join a team first' }, 403)
  return c.json({ success: true, data: teamGlossary(workspace.id) })
})

api.put('/team/glossary', async (c) => {
  const workspace = c.get('user').workspace
  if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') {
    return c.json({ success: false, message: 'only the team’s admins edit its glossary' }, 403)
  }
  const body = ((await c.req.json().catch(() => null)) ?? {}) as { terms?: unknown }
  try {
    return c.json({ success: true, data: setGlossary(workspace.id, body.terms) })
  } catch (error) {
    return boxError(c, error)
  }
})

/** The team's roles and who holds them; admins define and give them. */
api.get('/team/roles', (c) => {
  const workspace = c.get('user').workspace
  if (!workspace || workspace.status !== 1) return c.json({ success: false, message: 'join a team first' }, 403)
  const lang = c.req.query('lang') === 'vi' ? 'vi' : 'en'
  const presets = PRESET_ROLES.map((role) => ({ id: role.id, label: role.label[lang] }))
  return c.json({ success: true, data: { roles: teamRoles(workspace.id), holders: teamRoleHolders(workspace.id), presets } })
})

api.put('/team/roles', async (c) => {
  const workspace = c.get('user').workspace
  if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') {
    return c.json({ success: false, message: 'only the team’s admins define its roles' }, 403)
  }
  const body = ((await c.req.json().catch(() => null)) ?? {}) as { roles?: unknown }
  try {
    return c.json({ success: true, data: setTeamRoles(workspace.id, body.roles) })
  } catch (error) {
    return boxError(c, error)
  }
})

api.put('/team/roles/members/:userId', async (c) => {
  const user = c.get('user')
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') {
    return c.json({ success: false, message: 'only the team’s admins give roles' }, 403)
  }
  const userId = Number(c.req.param('userId'))
  const body = ((await c.req.json().catch(() => null)) ?? {}) as { roles?: unknown }
  try {
    const team = await teamMembers(c.req.header('cookie') ?? '', user.id)
    if (!team.some((member) => member.user_id === userId)) return c.json({ success: false, message: 'that person is not in your team' }, 400)
    return c.json({ success: true, data: setMemberTeamRoles(workspace.id, userId, body.roles) })
  } catch (error) {
    return boxError(c, error)
  }
})

api.get('/spaces', (c) => c.json({ success: true, data: listSpaces(c.get('user')) }))

api.get('/spaces-archived', (c) => c.json({ success: true, data: archivedSpaces(c.get('user')) }))

api.post('/spaces/:id/restore', (c) => {
  try {
    restoreSpace(c.get('user'), c.req.param('id'))
    return c.json({ success: true })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.get('/space-templates', (c) => c.json({ success: true, data: templateList(c.req.query('lang') === 'vi' ? 'vi' : 'en') }))

/** Creates a Space; a template also publishes its Box as version 1, in the template's language. */
api.post('/spaces', async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as SpaceInput & { template?: unknown; lang?: unknown }
  const template = body.template ? findTemplate(body.template) : undefined
  if (body.template && !template) return c.json({ success: false, message: 'unknown template' }, 400)
  try {
    const user = c.get('user')
    const space = createSpace(user, body)
    if (template) {
      const lang = body.lang === 'vi' ? 'vi' : 'en'
      const draft = draftBox(space.id, template.box(lang), { name: user.username, via: 'user' }, template.name[lang])
      decideBox(user, space, draft.version, true)
    }
    return c.json({ success: true, data: spaceView(user, space) })
  } catch (error) {
    return boxError(c, error)
  }
})

api.get('/spaces/:id', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    return c.json({
      success: true,
      data: {
        ...spaceView(c.get('user'), space),
        threads: spaceThreads(space.id, 200)
          .filter((thread) => visibleThread(c.get('user'), thread.id))
          .map(taskCard),
      },
    })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.patch('/spaces/:id', async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as SpaceInput
  try {
    return c.json({ success: true, data: spaceView(c.get('user'), updateSpace(c.get('user'), c.req.param('id'), body)) })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.delete('/spaces/:id', (c) => {
  try {
    archiveSpace(c.get('user'), c.req.param('id'))
    return c.json({ success: true })
  } catch (error) {
    return spaceError(c, error)
  }
})

/** Starts a task in a Space; everyone who can see the Space can open and join it. */
api.post('/spaces/:id/threads', async (c) => {
  let space: Space
  try {
    space = getSpace(c.get('user'), c.req.param('id'))
  } catch (error) {
    return spaceError(c, error)
  }
  if (!canWrite(c.get('user'), space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  if (!input.model) return c.json({ success: false, message: 'model is required' }, 400)
  const refused = await checkImages(input, input.model)
  if (refused) return c.json({ success: false, message: refused }, 400)
  const names = (input.entry?.data as { attachments?: { name: string }[] } | undefined)?.attachments
  const title = Array.from((input.text || names?.[0]?.name || '').replace(/\s+/g, ' ')).slice(0, 80).join('')
  const thread = createThread(c.get('user').id, title, input.model, space.id)
  addParticipant(thread.id, c.get('user').id, c.get('user').username)
  startTask(thread, space, { id: c.get('user').id, name: c.get('user').username })
  await submitAs(c.get('user'), thread, input)
  await mention(c, thread, space, input, Array.from(input.text).slice(0, 140).join(''))
  void nameThread(thread, input.text || names?.map((file) => file.name).join(', ') || '')
  return c.json({ success: true, data: threadView(c.get('user'), findThread(thread.id)!) })
})

/** Results the Space's tasks published, newest first. */
api.get('/spaces/:id/artifacts', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    const records = spaceThreads(space.id, 200).flatMap((thread) =>
      listArtifacts(thread.id).map((record) => ({ ...record, thread_id: thread.id, thread_title: thread.title }))
    )
    records.sort((a, b) => b.updated_at - a.updated_at)
    return c.json({ success: true, data: records.slice(0, 100) })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.get('/spaces/:id/files', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    return c.json({ success: true, data: listSpaceFiles(space.id) })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.post('/spaces/:id/files', async (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    if (!canWrite(c.get('user'), space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const form = await c.req.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File) || file.size === 0) return c.json({ success: false, message: 'no file' }, 400)
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ success: false, message: 'file is larger than 20 MB' }, 413)
    const added = await addSpaceFile(c.get('user'), space, file, form?.get('folder'))
    touchSpace(space.id)
    // Documents this one may replace, for the uploader to confirm; a new version of the same path needs no question.
    const candidates = added.version === 1 ? replacementCandidates(space.id, added.id) : []
    return c.json({ success: true, data: { ...added, candidates } })
  } catch (error) {
    if (error instanceof SpaceProblem) return spaceError(c, error)
    console.error('ebox space upload failed:', error)
    return c.json({ success: false, message: error instanceof Error ? error.message : 'upload failed' }, 502)
  }
})

/** The uploader, the Space's managers, and team admins delete a file. */
api.delete('/spaces/:id/files/:fileId', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const file = getSpaceFile(space.id, c.req.param('fileId'))
    if (!file) return c.json({ success: false, message: 'file not found' }, 404)
    if (file.uploaded_by !== user.id && !canManage(user, space)) {
      return c.json({ success: false, message: 'only who uploaded this file can delete it' }, 403)
    }
    deleteSpaceFile(space.id, file.id)
    return c.json({ success: true })
  } catch (error) {
    return spaceError(c, error)
  }
})

/** Every version of a document, newest first. */
api.get('/spaces/:id/files/:fileId/versions', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    const file = getSpaceFile(space.id, c.req.param('fileId'))
    if (!file) return c.json({ success: false, message: 'file not found' }, 404)
    return c.json({ success: true, data: fileVersions(space.id, file.path) })
  } catch (error) {
    return spaceError(c, error)
  }
})

/**
 * People who can write mark a document replaced by a newer one
 * (`superseded_by`: its path), make it active again (`superseded_by`: null),
 * or set the date it takes effect.
 */
api.patch('/spaces/:id/files/:fileId', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const file = getSpaceFile(space.id, c.req.param('fileId'))
    if (!file) return c.json({ success: false, message: 'file not found' }, 404)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { superseded_by?: unknown; effective_from?: unknown }
    let next = file
    if (body.effective_from !== undefined) next = setEffectiveFrom(space.id, file.id, body.effective_from)
    if (typeof body.superseded_by === 'string') next = supersede(space.id, file.path, body.superseded_by)
    else if (body.superseded_by === null) next = reactivate(space.id, file.id)
    return c.json({ success: true, data: next })
  } catch (error) {
    return spaceError(c, error)
  }
})

/** A person turns a date found in a document into a task in the Box. */
api.post('/spaces/:id/files/:fileId/tasks', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const file = getSpaceFile(space.id, c.req.param('fileId'))
    if (!file) return c.json({ success: false, message: 'file not found' }, 404)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { title?: unknown; due?: unknown; model?: unknown }
    const title = Array.from(String(body.title ?? '').replace(/\s+/g, ' ').trim()).slice(0, 200).join('')
    if (!title) return c.json({ success: false, message: 'title is required' }, 400)
    if (typeof body.model !== 'string' || !body.model) return c.json({ success: false, message: 'model is required' }, 400)
    const due = typeof body.due === 'string' ? body.due : null
    parseDue(due)
    const thread = createThread(user.id, title, body.model, space.id)
    addParticipant(thread.id, user.id, user.username)
    const task = startTask(thread, space, { id: user.id, name: user.username }, due, `${file.path} · v${file.version}`)
    touchSpace(space.id)
    return c.json({ success: true, data: taskView(user, space, task) })
  } catch (error) {
    return boxError(c, error)
  }
})

/** A person confirms or dismisses a replacement the agent proposed. */
api.post('/spaces/:id/supersessions/:proposalId', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { accept?: unknown }
    decideSupersede(space.id, c.req.param('proposalId'), body.accept === true)
    return c.json({ success: true })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.get('/spaces/:id/files/:fileId/content', async (c) => {
  let attachment: Attachment | undefined
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    attachment = spaceFileAttachment(space.id, c.req.param('fileId'))
  } catch (error) {
    return spaceError(c, error)
  }
  if (!attachment) return c.json({ success: false, message: 'file not found' }, 404)
  const bytes = await attachmentBytes(attachment)
  const inline = isImage(attachment.mime)
  return c.body(Buffer.from(bytes), 200, {
    'Content-Type': inline ? attachment.mime : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=3600',
  })
})

api.get('/spaces/:id/search', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    const query = (c.req.query('q') ?? '').slice(0, 200)
    return c.json({ success: true, data: searchSpaceFiles(space.id, query, 100) })
  } catch (error) {
    return spaceError(c, error)
  }
})


// ---------------------------------------------------------------------------
// Box: the Space's standing view of its tasks, and the actions people take

/** Everything the Box sidebar shows for one Space, filtered to what the caller may see. */
api.get('/spaces/:id/box', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const { version, definition } = boxOf(space.id)
    const manager = canManage(user, space)
    const draft = manager ? boxDraft(space.id) : undefined
    const tasks = spaceTasks(space.id)
      .filter((task) => canSeeTask(user, space, task, definition))
      .filter((task) => task.stage !== DRAFT || task.requester_id === user.id || manager)
      .map((task) => taskView(user, space, task))
    return c.json({
      success: true,
      data: {
        version,
        definition,
        role: spaceRole(user, space),
        my_roles: rolesIn(space, user.id),
        tasks,
        draft: draft ?? null,
        history: manager ? boxHistory(space.id).map(({ definition: _d, ...rest }) => rest) : [],
        knowledge: manager ? pendingKnowledge(space.id) : [],
        supersessions: canWrite(user, space) ? pendingSupersessions(space.id) : [],
        files: recentFileVersions(space.id),
      },
    })
  } catch (error) {
    return boxError(c, error)
  }
})

/** The Space's people with their Space role and Box roles; managers edit them. */
api.get('/spaces/:id/people', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const team = await teamMembers(c.req.header('cookie') ?? '', user.id)
    const people = new Map(spacePeople(space.id).map((person) => [person.user_id, person.role]))
    const roles = boxRoles(space.id)
    const visible = team.filter((member) => space.visibility === 'workspace' || people.has(member.user_id) || member.user_id === space.created_by)
    return c.json({
      success: true,
      data: visible.map((member) => ({
        user_id: member.user_id,
        name: member.display_name || member.username,
        username: member.username,
        role: member.user_id === space.created_by ? 'manager' : (people.get(member.user_id) ?? 'member'),
        creator: member.user_id === space.created_by,
        box_roles: roles.filter((row) => row.user_id === member.user_id).map((row) => row.role),
        team_roles: memberTeamRoles(space.workspace_id, member.user_id),
      })),
    })
  } catch (error) {
    return boxError(c, error)
  }
})

api.put('/spaces/:id/people/:userId', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const userId = Number(c.req.param('userId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { role?: unknown; box_roles?: unknown }
    const team = await teamMembers(c.req.header('cookie') ?? '', user.id)
    const teamIds = team.map((member) => member.user_id)
    if (body.role !== undefined) {
      setSpacePerson(user, space, userId, body.role === null ? null : (String(body.role) as 'manager' | 'member' | 'viewer'), teamIds)
    }
    if (body.box_roles !== undefined) {
      if (!canManage(user, space)) return c.json({ success: false, message: 'only the space’s managers change its people' }, 403)
      if (!teamIds.includes(userId)) return c.json({ success: false, message: 'that person is not in your team' }, 400)
      const declared = new Set(boxOf(space.id).definition.roles.map((role) => role.id))
      const roles = Array.isArray(body.box_roles) ? body.box_roles.map(String).filter((role) => declared.has(role)) : []
      setBoxRoles(space.id, userId, roles)
    }
    return c.json({ success: true })
  } catch (error) {
    return boxError(c, error)
  }
})

/** Resolves the Space and one of its tasks the caller may see. */
function taskOf(user: GatewayUser, spaceId: string, threadId: string): { space: Space; task: Task } {
  const space = getSpace(user, spaceId)
  const task = findTask(threadId)
  if (!task || task.space_id !== space.id || !canSeeTask(user, space, task)) throw new BoxProblem('task not found', 404)
  return { space, task }
}

api.get('/spaces/:id/tasks/:threadId', (c) => {
  try {
    const { space, task } = taskOf(c.get('user'), c.req.param('id'), c.req.param('threadId'))
    return c.json({ success: true, data: { ...taskView(c.get('user'), space, task), events: taskEvents(task.thread_id) } })
  } catch (error) {
    return boxError(c, error)
  }
})

api.post('/spaces/:id/tasks/:threadId/actions', async (c) => {
  try {
    const user = c.get('user')
    const { space, task } = taskOf(user, c.req.param('id'), c.req.param('threadId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { action?: unknown; version?: unknown; note?: unknown }
    const next = act(user, space, task, String(body.action ?? ''), body.version, body.note)
    const label = boxOf(space.id).definition.actions.find((action) => action.id === body.action)?.label ?? String(body.action)
    announce(next, user, label)
    return c.json({ success: true, data: taskView(user, space, next) })
  } catch (error) {
    return boxError(c, error)
  }
})

api.patch('/spaces/:id/tasks/:threadId', async (c) => {
  try {
    const user = c.get('user')
    const { space, task } = taskOf(user, c.req.param('id'), c.req.param('threadId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
    let assignee: { id: number; name: string } | null | undefined
    if (body.assignee_id !== undefined) {
      if (body.assignee_id === null) {
        assignee = null
      } else {
        const team = await teamMembers(c.req.header('cookie') ?? '', user.id)
        const member = team.find((item) => item.user_id === Number(body.assignee_id))
        if (!member) return c.json({ success: false, message: 'that person is not in your team' }, 400)
        assignee = { id: member.user_id, name: member.display_name || member.username }
      }
    }
    const next = editTask(
      user,
      space,
      task,
      {
        assignee,
        due_date: body.due_date === undefined ? undefined : (body.due_date as string | null),
        fields: body.fields && typeof body.fields === 'object' ? (body.fields as Record<string, unknown>) : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
      },
      body.version
    )
    if (assignee && assignee.id !== user.id) announce(next, user, `assigned it to ${assignee.name}`)
    return c.json({ success: true, data: taskView(user, space, next) })
  } catch (error) {
    return boxError(c, error)
  }
})

/** A person accepts or dismisses the agent's pending suggestion. */
api.post('/spaces/:id/tasks/:threadId/suggestion', async (c) => {
  try {
    const user = c.get('user')
    const { space, task } = taskOf(user, c.req.param('id'), c.req.param('threadId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { accept?: unknown; version?: unknown; note?: unknown }
    const next = body.accept === true ? acceptSuggestion(user, space, task, body.version, body.note) : dismissSuggestion(user, space, task, body.version)
    if (body.accept === true) announce(next, user, 'accepted Ebox’s suggestion')
    return c.json({ success: true, data: taskView(user, space, next) })
  } catch (error) {
    return boxError(c, error)
  }
})

/** The requester or a manager keeps or discards a task the agent drafted. */
api.post('/spaces/:id/tasks/:threadId/draft', async (c) => {
  try {
    const user = c.get('user')
    const { space, task } = taskOf(user, c.req.param('id'), c.req.param('threadId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { keep?: unknown }
    const next = confirmDraft(user, space, task, body.keep === true)
    return c.json({ success: true, data: body.keep === true ? taskView(user, space, next) : null })
  } catch (error) {
    return boxError(c, error)
  }
})

/** A manager publishes or discards the pending Box definition. */
api.post('/spaces/:id/box/versions/:version', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { publish?: unknown }
    const decided = decideBox(user, space, Number(c.req.param('version')), body.publish === true)
    return c.json({ success: true, data: { version: decided.version, state: decided.state } })
  } catch (error) {
    return boxError(c, error)
  }
})

/** A manager approves a knowledge note into the Space folder, or discards it. */
api.post('/spaces/:id/knowledge/:noteId', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { approve?: unknown }
    const added = await decideKnowledge(user, space, c.req.param('noteId'), body.approve === true, (note) =>
      addSpaceFile(user, space, new File([note.content], note.name, { type: 'text/markdown' }), 'knowledge')
    )
    touchSpace(space.id)
    return c.json({ success: true, data: added })
  } catch (error) {
    if (error instanceof BoxProblem || error instanceof SpaceProblem) return boxError(c, error)
    console.error('ebox knowledge approval failed:', error)
    return c.json({ success: false, message: error instanceof Error ? error.message : 'could not save the note' }, 502)
  }
})

/** Every task across the caller's Spaces that waits on them: assigned, actionable, or a draft to confirm. */
api.get('/inbox', (c) => {
  const user = c.get('user')
  const items = listSpaces(user).flatMap((space) => {
    const definition = boxOf(space.id).definition
    return spaceTasks(space.id)
      .filter((task) => canSeeTask(user, space, task, definition))
      .map((task) => ({ space, view: taskView(user, space, task) }))
      .filter(({ view }) => {
        if (view.stage === DRAFT) return view.requester_id === user.id
        if (definition.stages.find((stage) => stage.id === view.stage)?.final) return false
        return view.assignee_id === user.id || view.actions.some((action) => action.id !== 'cancel') || view.suggestion !== null
      })
      .map(({ space: from, view }) => ({ ...view, space_name: from.name }))
  })
  items.sort((a, b) => (a.due_at ?? Infinity) - (b.due_at ?? Infinity))
  return c.json({ success: true, data: items.slice(0, 200) })
})

const app = new Hono()
app.onError((error, c) => {
  console.error('unhandled ebox error:', error)
  return c.json({ success: false, message: 'internal server error' }, 500)
})
const tooLarge = (c: Context) => c.json({ success: false, message: 'request body too large' }, 413)
const uploadLimit = bodyLimit({ maxSize: MAX_UPLOAD_BYTES + 64 * 1024, onError: tooLarge })
const messageLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge })
const isUpload = (c: Context) =>
  c.req.path === '/ebox-api/uploads' || (c.req.method === 'POST' && /^\/ebox-api\/spaces\/[\w-]+\/files$/.test(c.req.path))
app.use('*', (c, next) => (isUpload(c) ? uploadLimit(c, next) : messageLimit(c, next)))
app.get('/healthz', (c) => c.json({ status: 'ok' }))
app.route('/ebox-api', api)
// Ebox was BoxAI Agent at /agent/; old links, bookmarks, and notifications land here.
app.get('/agent', (c) => c.redirect('/ebox/', 301))
app.get('/agent/*', (c) => {
  const url = new URL(c.req.url)
  return c.redirect(url.pathname.replace(/^\/agent/, '/ebox') + url.search, 301)
})

// The web app's build, when EBOX_WEB_DIR names it: hashed assets cache for
// good, and every other /ebox/ path gets index.html for client routing.
const webDir = process.env.EBOX_WEB_DIR?.trim()
if (webDir) {
  const toFile = (path: string) => path.replace(/^\/ebox/, '')
  app.get('/ebox', (c) => c.redirect('/ebox/'))
  app.use(
    '/ebox/static/*',
    serveStatic({
      root: webDir,
      rewriteRequestPath: toFile,
      onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
    })
  )
  app.use(
    '/ebox/*',
    serveStatic({
      root: webDir,
      rewriteRequestPath: toFile,
      onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
    })
  )
  app.get(
    '/ebox/*',
    serveStatic({
      root: webDir,
      path: 'index.html',
      onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
    })
  )
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  console.log(`ebox listening on ${config.host}:${config.port}`)
})

failInterrupted()
migrateSpaceIndex()
summarizeMissing()
backfillTasks()
await recover()

// Due-date reminders: the Box's remind_days for the assignee, and overdue to the Space's managers.
const managersOf = (spaceId: string) => {
  const space = db().prepare('SELECT id, created_by FROM spaces WHERE id = ?').get(spaceId) as { id: string; created_by: number } | undefined
  return space ? spaceManagers(space) : []
}
const remind = () => {
  try {
    for (const reminder of dueReminders(Date.now(), managersOf)) {
      const { task, daysLeft } = reminder
      const when = task.due_at! < Date.now() ? `overdue since ${dueDate(task.due_at)}` : daysLeft === 0 ? 'due today' : `due in ${daysLeft} days`
      for (const userId of reminder.userIds) {
        void notifyUser(userId, { title: `#${task.number} ${task.title}`, body: `⏰ ${when}`, url: `/ebox/t/${task.thread_id}`, tag: `${task.thread_id}-due` }, 'due')
      }
    }
  } catch (error) {
    console.error('ebox reminders failed:', error)
  }
}
remind()
const reminders = setInterval(remind, 10 * 60_000)

process.once('SIGTERM', () => {
  console.log('ebox stopping')
  clearInterval(reminders)
  server.close()
  void closeAll().finally(() => process.exit(0))
})
