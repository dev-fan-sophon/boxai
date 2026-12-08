import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { assertConfig, config } from './config'
import { db } from './db'
import { chatRoute } from './routes/chat'
import { conversationsRoute } from './routes/conversations'
import { memoriesRoute } from './routes/memories'
import { personasRoute } from './routes/personas'

assertConfig()

const app = new Hono()

app.onError((err, c) => {
  console.error('unhandled chat-service error:', err)
  return c.json({ success: false, message: 'internal server error' }, 500)
})

app.use(
  '*',
  bodyLimit({
    maxSize: 2 * 1024 * 1024,
    onError: (c) =>
      c.json({ success: false, message: 'request body too large' }, 413),
  })
)

app.get('/healthz', (c) => c.json({ status: 'ok' }))
app.get('/readyz', async (c) => {
  try {
    await db.execute(sql`select 1`)
    return c.json({ status: 'ok' })
  } catch {
    return c.json({ status: 'unavailable' }, 503)
  }
})
app.route('/v1/chat', chatRoute)
app.route('/api/playground/conversations', conversationsRoute)
app.route('/api/playground/memories', memoriesRoute)
app.route('/api/playground/personas', personasRoute)

const server = Bun.serve({
  port: config.port,
  hostname: config.host,
  // Tool calls can legitimately stay quiet for several minutes. Nginx owns
  // the external stream timeout; disabling Bun's shorter per-request timeout
  // prevents a successful long-running tool from being truncated.
  idleTimeout: 0,
  fetch: app.fetch,
})

console.log(`boxai-chat listening on ${config.host}:${config.port}`)

// A rolling deploy moves traffic to the new instance first, then stops this
// one: stop accepting connections and let in-flight chat streams finish.
process.once('SIGTERM', async () => {
  console.log('boxai-chat draining in-flight requests')
  await server.stop()
  process.exit(0)
})
