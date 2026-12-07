import { createMiddleware } from 'hono/factory'

import { GatewayError, resolveSession } from './gateway/client'
import type { GatewayUser } from './gateway/client'

/**
 * The gateway remains the single authority on identity: this middleware
 * forwards the browser's cookie to /api/internal/session and caches the
 * result briefly so a streaming conversation does not hammer the gateway.
 */

const SESSION_CACHE_TTL_MS = 30_000
const sessionCache = new Map<string, { user: GatewayUser; expires: number }>()

export type AuthEnv = {
  Variables: { user: GatewayUser; authDurationMs: number }
}

function extractSessionCookie(cookieHeader: string | undefined): string {
  if (!cookieHeader) return ''
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith('session=') && trimmed.length > 'session='.length) {
      return trimmed
    }
  }
  return ''
}

export const sessionAuth = createMiddleware<AuthEnv>(async (c, next) => {
  const startedAt = performance.now()
  const sessionCookie = extractSessionCookie(c.req.header('cookie'))
  if (!sessionCookie) {
    return c.json({ success: false, message: 'not logged in' }, 401)
  }
  const cached = sessionCache.get(sessionCookie)
  if (cached && cached.expires > Date.now()) {
    c.set('user', cached.user)
    c.set('authDurationMs', performance.now() - startedAt)
    return next()
  }
  let user: GatewayUser
  try {
    user = await resolveSession(sessionCookie)
  } catch (error) {
    if (
      error instanceof GatewayError &&
      (error.status === 200 || error.status === 401 || error.status === 403)
    ) {
      sessionCache.delete(sessionCookie)
      return c.json({ success: false, message: 'not logged in' }, 401)
    }
    return c.json(
      { success: false, message: 'authentication service unavailable' },
      503
    )
  }
  if (sessionCache.size > 10_000) {
    sessionCache.clear()
  }
  sessionCache.set(sessionCookie, {
    user,
    expires: Date.now() + SESSION_CACHE_TTL_MS,
  })
  c.set('user', user)
  c.set('authDurationMs', performance.now() - startedAt)
  return next()
})
