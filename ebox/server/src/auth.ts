import { createMiddleware } from 'hono/factory'

import { config } from './config.ts'
import { demoPerson, hasDemoAccess } from './demo.ts'
import { GatewayError, resolveSession, seeUser } from './gateway.ts'
import type { GatewayUser } from './gateway.ts'

/**
 * The gateway is the single authority on identity: the browser's session
 * cookie is forwarded to /api/internal/session and the answer cached briefly,
 * so an open event stream does not ask on every request.
 */

const TTL_MS = 30_000
const cache = new Map<string, { user: GatewayUser; expires: number }>()

export type AuthEnv = { Variables: { user: GatewayUser } }

function sessionCookie(header: string | undefined): string {
  for (const part of (header ?? '').split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith('session=') && trimmed.length > 'session='.length) {
      return trimmed
    }
  }
  return ''
}

export const sessionAuth = createMiddleware<AuthEnv>(async (c, next) => {
  if (config.demoCode) {
    if (!hasDemoAccess(c.req.header('cookie'))) return c.json({ success: false, message: 'the demo needs its access code' }, 401)
    const visitor = demoPerson(c.req.header('cookie'))
    seeUser(visitor, '')
    c.set('user', visitor)
    return next()
  }
  if (config.devUserId) {
    c.set('user', { id: config.devUserId, username: 'dev', role: 1, group: 'default', agent_allowed: true, workspace: null })
    return next()
  }
  const cookie = sessionCookie(c.req.header('cookie'))
  if (!cookie) return c.json({ success: false, message: 'not logged in' }, 401)
  // /me reads the session fresh, so joining or leaving a team takes effect
  // on the next page load instead of after the cache expires.
  const cached = c.req.path.endsWith('/me') ? undefined : cache.get(cookie)
  if (cached && cached.expires > Date.now()) {
    seeUser(cached.user, cookie)
    c.set('user', cached.user)
    return next()
  }
  let user: GatewayUser
  try {
    user = await resolveSession(cookie)
  } catch (error) {
    if (error instanceof GatewayError && [200, 401, 403].includes(error.status ?? 0)) {
      cache.delete(cookie)
      return c.json({ success: false, message: 'not logged in' }, 401)
    }
    return c.json({ success: false, message: 'authentication service unavailable' }, 503)
  }
  if (cache.size > 10_000) cache.clear()
  cache.set(cookie, { user, expires: Date.now() + TTL_MS })
  seeUser(user, cookie)
  c.set('user', user)
  return next()
})
