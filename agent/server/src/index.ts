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
import { createThread, deleteThread, getThread, listThreads, updateThread } from './store.ts'

assertConfig()

/** Pilot access: administrators plus the users listed in AGENT_ALLOWED_USER_IDS. */
const allowedUsers = new Set(
  (process.env.AGENT_ALLOWED_USER_IDS ?? '')
    .split(',')
    .map((id) => Number(id.trim()))
    .filter((id) => Number.isSafeInteger(id) && id > 0)
)
const ADMIN_ROLE = 10

const MAX_MESSAGE_CHARS = 100_000
const MODEL_ID = /^[\w.:/@+-]{1,128}$/
const REQUEST_ID = /^[\w-]{8,64}$/

type Input = { content: string; model?: string; requestId: string }

async function readInput(c: Context): Promise<Input | string> {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return 'invalid request body'
  const content = typeof body.content === 'string' ? body.content.trim() : ''
  if (!content) return 'message is empty'
  if (content.length > MAX_MESSAGE_CHARS) return 'message is too long'
  const model = typeof body.model === 'string' ? body.model : undefined
  if (model !== undefined && !MODEL_ID.test(model)) return 'invalid model'
  const requestId = typeof body.requestId === 'string' ? body.requestId : ''
  if (!REQUEST_ID.test(requestId)) return 'invalid request id'
  return { content, model, requestId }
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

const api = new Hono<AuthEnv>()

api.use('*', sessionAuth)
api.use('*', async (c, next) => {
  const user = c.get('user')
  if (user.role >= ADMIN_ROLE || allowedUsers.has(user.id) || config.devUserId) {
    return next()
  }
  return c.json({ success: false, message: 'agent pilot access required' }, 403)
})

api.get('/me', (c) => {
  const user = c.get('user')
  return c.json({ success: true, data: { id: user.id, username: user.username } })
})

api.get('/models', async (c) => {
  return c.json({ success: true, data: await agentModels(c.req.header('cookie') ?? '') })
})

api.get('/threads', (c) => {
  return c.json({ success: true, data: listThreads(c.get('user').id, 200) })
})

api.post('/threads', async (c) => {
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  if (!input.model) return c.json({ success: false, message: 'model is required' }, 400)
  const title = Array.from(input.content.replace(/\s+/g, ' ')).slice(0, 80).join('')
  const thread = createThread(c.get('user').id, title, input.model)
  await submit(thread, input)
  return c.json({ success: true, data: getThread(thread.user_id, thread.id) })
})

api.get('/threads/:id', (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: thread })
})

api.patch('/threads/:id', async (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  const body = (await c.req.json().catch(() => null)) as { title?: unknown } | null
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : ''
  if (!title) return c.json({ success: false, message: 'title is empty' }, 400)
  updateThread(thread.id, { title })
  return c.json({ success: true, data: getThread(thread.user_id, thread.id) })
})

api.delete('/threads/:id', async (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  deleteThread(thread.id)
  await closeThread(thread)
  return c.json({ success: true })
})

api.post('/threads/:id/messages', async (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  const input = await readInput(c)
  if (typeof input === 'string') return c.json({ success: false, message: input }, 400)
  await submit(thread, input)
  return c.json({ success: true })
})

api.post('/threads/:id/stop', async (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
  if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
  await stop(thread)
  return c.json({ success: true })
})

api.get('/threads/:id/entries', async (c) => {
  const thread = getThread(c.get('user').id, c.req.param('id'))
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
  const thread = getThread(c.get('user').id, c.req.param('id'))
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

const app = new Hono()
app.onError((error, c) => {
  console.error('unhandled agent error:', error)
  return c.json({ success: false, message: 'internal server error' }, 500)
})
app.use(
  '*',
  bodyLimit({
    maxSize: 1024 * 1024,
    onError: (c) => c.json({ success: false, message: 'request body too large' }, 413),
  })
)
app.get('/healthz', (c) => c.json({ status: 'ok' }))
app.route('/agent-api', api)

// The web app's build, when AGENT_WEB_DIR names it: hashed assets cache for
// good, and every other /agent/ path gets index.html for client routing.
const webDir = process.env.AGENT_WEB_DIR?.trim()
if (webDir) {
  const toFile = (path: string) => path.replace(/^\/agent/, '')
  app.get('/agent', (c) => c.redirect('/agent/'))
  app.use(
    '/agent/static/*',
    serveStatic({
      root: webDir,
      rewriteRequestPath: toFile,
      onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
    })
  )
  app.use(
    '/agent/*',
    serveStatic({
      root: webDir,
      rewriteRequestPath: toFile,
      onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
    })
  )
  app.get(
    '/agent/*',
    serveStatic({
      root: webDir,
      path: 'index.html',
      onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
    })
  )
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  console.log(`boxai-agent listening on ${config.host}:${config.port}`)
})

await recover()

process.once('SIGTERM', () => {
  console.log('boxai-agent stopping')
  server.close()
  void closeAll().finally(() => process.exit(0))
})
