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
  getAttachment,
  isImage,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_BYTES,
  viewOf,
} from './attachments.ts'
import type { Attachment } from './attachments.ts'
import { acceptsImages } from './catalog.ts'
import { nameThread } from './title.ts'
import {
  addParticipant,
  createThread,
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
  canDeleteThread,
  canManage,
  createSpace,
  getSpace,
  listSpaces,
  SpaceProblem,
  spaceMembers,
  spaceThreads,
  threadFor,
  touchSpace,
  updateSpace,
} from './spaces.ts'
import type { Space, SpaceInput } from './spaces.ts'
import {
  addSpaceFile,
  deleteSpaceFile,
  getSpaceFile,
  listSpaceFiles,
  migrateSpaceIndex,
  searchSpaceFiles,
  spaceFileAttachment,
} from './space-files.ts'
import type { GatewayUser } from './gateway.ts'
import { waitingArtifacts } from './artifacts.ts'

assertConfig()

const MAX_MESSAGE_CHARS = 100_000
const MODEL_ID = /^[\w.:/@+-]{1,128}$/
const REQUEST_ID = /^[\w-]{8,64}$/

type Input = SubmitInput & { text: string }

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
  if (ids.length === 0) return { text, content: text, model, requestId }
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
  return { ...thread, space, can_delete: canDeleteThread(user, thread) }
}

/**
 * In a Space several people write in one thread: each message is recorded
 * with its author, and the model reads who said it.
 */
function signed(input: Input, user: GatewayUser): Input {
  const author = user.username
  const tag = `[From ${author}] `
  const content =
    typeof input.content === 'string'
      ? tag + input.content
      : input.content.map((part, index) => (index === 0 && part.type === 'text' ? { ...part, text: tag + part.text } : part))
  const data = (input.entry?.data ?? { text: input.text, attachments: [] }) as Record<string, unknown>
  return { ...input, content, entry: { kind: 'boxai.user', data: { ...data, author } } }
}

/** Submits a user's message, recording them as a participant of a Space thread. */
async function submitAs(user: GatewayUser, thread: Thread, input: Input): Promise<void> {
  if (!thread.space_id) return submit(thread, input)
  addParticipant(thread.id, user.id, user.username)
  touchSpace(thread.space_id)
  return submit(thread, signed(input, user), user.id)
}

function spaceError(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
  throw error
}

/** A Space's task card: who started it, its state, and whether it waits on someone. */
function taskCard(thread: Thread) {
  const people = participants(thread.id)
  return {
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
  return { ...space, can_manage: canManage(user, space), members: spaceMembers(space.id) }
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
    },
  })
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

api.delete('/push/subscriptions', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { endpoint?: unknown } | null
  if (typeof body?.endpoint !== 'string') return c.json({ success: false, message: 'invalid subscription' }, 400)
  deletePushSubscription(body.endpoint, c.get('user').id)
  return c.json({ success: true })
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
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: threadView(c.get('user'), thread) })
})

api.patch('/threads/:id', async (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (!canDeleteThread(c.get('user'), thread)) return c.json({ success: false, message: 'only who started this task can rename it' }, 403)
  const body = (await c.req.json().catch(() => null)) as { title?: unknown } | null
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : ''
  if (!title) return c.json({ success: false, message: 'title is empty' }, 400)
  updateThread(thread.id, { title })
  return c.json({ success: true, data: threadView(c.get('user'), findThread(thread.id)!) })
})

api.delete('/threads/:id', async (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  if (!canDeleteThread(c.get('user'), thread)) return c.json({ success: false, message: 'only who started this task can delete it' }, 403)
  deleteThread(thread.id)
  await closeThread(thread)
  return c.json({ success: true })
})

api.post('/threads/:id/messages', async (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  const refused = await checkImages(input, input.model ?? thread.model)
  if (refused) return c.json({ success: false, message: refused }, 400)
  await submitAs(c.get('user'), thread, input)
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

api.get('/uploads/:id/content', async (c) => {
  const attachment = getAttachment(c.get('user').id, c.req.param('id'))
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

api.get('/threads/:id/artifacts', (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: listArtifacts(thread.id) })
})

api.get('/threads/:id/artifacts/:name', (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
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
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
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
        data: { name: record.name, version: record.version, title: record.title, summary },
      },
    },
    c.get('user').id
  )
  return c.json({ success: true, data: record })
})

api.post('/threads/:id/stop', async (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  await stop(thread)
  return c.json({ success: true })
})

api.get('/threads/:id/entries', async (c) => {
  const thread = threadFor(c.get('user'), c.req.param('id'))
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
  const thread = threadFor(c.get('user'), c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  c.header('X-Accel-Buffering', 'no')
  return streamSSE(c, async (stream) => {
    const aborted = new AbortController()
    stream.onAbort(() => aborted.abort())
    const { handle, release } = await watch(thread, aborted.signal)
    try {
      await stream.writeSSE({ event: 'view', data: JSON.stringify(clientView(handle.value)) })
      handle.start(async (call) => {
        if (call.kind !== 'value') return
        await stream.writeSSE({ event: 'view', data: JSON.stringify(clientView(call.value)) })
      })
      const heartbeat = setInterval(() => void stream.write(': ping\n\n'), 15_000)
      await handle.closed
      clearInterval(heartbeat)
    } finally {
      release()
    }
  })
})

api.get('/spaces', (c) => c.json({ success: true, data: listSpaces(c.get('user')) }))

api.post('/spaces', async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as SpaceInput
  try {
    return c.json({ success: true, data: spaceView(c.get('user'), createSpace(c.get('user'), body)) })
  } catch (error) {
    return spaceError(c, error)
  }
})

api.get('/spaces/:id', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    return c.json({
      success: true,
      data: { ...spaceView(c.get('user'), space), threads: spaceThreads(space.id, 200).map(taskCard) },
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
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  if (!input.model) return c.json({ success: false, message: 'model is required' }, 400)
  const refused = await checkImages(input, input.model)
  if (refused) return c.json({ success: false, message: refused }, 400)
  const names = (input.entry?.data as { attachments?: { name: string }[] } | undefined)?.attachments
  const title = Array.from((input.text || names?.[0]?.name || '').replace(/\s+/g, ' ')).slice(0, 80).join('')
  const thread = createThread(c.get('user').id, title, input.model, space.id)
  await submitAs(c.get('user'), thread, input)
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
    const form = await c.req.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File) || file.size === 0) return c.json({ success: false, message: 'no file' }, 400)
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ success: false, message: 'file is larger than 20 MB' }, 413)
    const added = await addSpaceFile(c.get('user'), space, file, form?.get('folder'))
    touchSpace(space.id)
    return c.json({ success: true, data: added })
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
await recover()

process.once('SIGTERM', () => {
  console.log('ebox stopping')
  server.close()
  void closeAll().finally(() => process.exit(0))
})
