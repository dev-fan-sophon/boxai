import { afterEach, expect, test } from 'bun:test'
import { Hono } from 'hono'

import { sessionAuth } from './auth'
import type { AuthEnv } from './auth'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function buildApp() {
  const app = new Hono<AuthEnv>()
  app.use('*', sessionAuth)
  app.get('/whoami', (c) => c.json({ ok: true, user: c.get('user') }))
  return app
}

test('sessionAuth rejects missing or non-session cookies without calling gateway', async () => {
  process.env.INTERNAL_SERVICE_SECRET = 'internal-test-secret'
  let calls = 0
  globalThis.fetch = Object.assign(
    async () => {
      calls += 1
      return Response.json({ success: true, data: {} })
    },
    { preconnect: () => {} }
  )

  const app = buildApp()
  const res1 = await app.request('/whoami')
  expect(res1.status).toBe(401)
  const res2 = await app.request('/whoami', {
    headers: { Cookie: 'theme=dark; foo=bar' },
  })
  expect(res2.status).toBe(401)
  expect(calls).toBe(0)
})

test('sessionAuth forwards only session= cookie and separates 401 vs 503', async () => {
  process.env.INTERNAL_SERVICE_SECRET = 'internal-test-secret'
  const seenCookies: string[] = []
  let mode: 'ok' | 'unauth' | 'down' = 'ok'

  globalThis.fetch = Object.assign(
    async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      seenCookies.push(headers.get('cookie') ?? '')
      if (mode === 'ok') {
        return Response.json({
          success: true,
          data: { id: 7, username: 'alice', role: 1, group: 'default' },
        })
      }
      if (mode === 'unauth') {
        return Response.json({ success: false, message: 'no authenticated session' })
      }
      return Response.json(
        { success: false, message: 'session lookup unavailable' },
        { status: 503 }
      )
    },
    { preconnect: () => {} }
  )

  const app = buildApp()

  const authed = await app.request('/whoami', {
    headers: { Cookie: 'other=1; session=tok_ok_1; extra=2' },
  })
  expect(authed.status).toBe(200)
  expect(seenCookies).toEqual(['session=tok_ok_1'])

  mode = 'unauth'
  const rejected = await app.request('/whoami', {
    headers: { Cookie: 'session=tok_bad_1' },
  })
  expect(rejected.status).toBe(401)

  mode = 'down'
  const unavailable = await app.request('/whoami', {
    headers: { Cookie: 'session=tok_down_1' },
  })
  expect(unavailable.status).toBe(503)
})
