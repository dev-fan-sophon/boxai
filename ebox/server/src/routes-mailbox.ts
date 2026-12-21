import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import {
  disconnectMailbox,
  keepsCandidates,
  mailboxLog,
  mailboxStatus,
  MailboxProblem,
  pauseMailbox,
  readSettings,
  saveMailbox,
  syncMailbox,
  testConnection,
} from './mailbox.ts'
import { canManage, canWrite, getSpace, SpaceProblem } from './spaces.ts'
import type { Space } from './spaces.ts'

/**
 * A recruiting desk's mailbox: its managers connect, test, pause, and disconnect it; everyone who
 * works in the desk sees how it is doing and the applications waiting for confirmation.
 */
export const mailboxRoutes = new Hono<AuthEnv>()

function failure(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof MailboxProblem) return c.json({ success: false, message: error.message, code: error.code }, error.status)
  if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
  throw error
}

/** The desk, when the caller may manage it. */
function managed(c: Context<AuthEnv>): Space {
  const space = getSpace(c.get('user'), c.req.param('id')!)
  if (!canManage(c.get('user'), space)) throw new MailboxProblem('only the desk’s managers connect its mailbox', 403)
  return space
}

const body = async (c: Context<AuthEnv>) => {
  const value = (await c.req.json().catch(() => null)) as unknown
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

mailboxRoutes.get('/spaces/:id/mailbox', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const manager = canManage(user, space)
    const status = mailboxStatus(space.id, manager)
    // Viewers see that it runs, not who applied.
    if (!canWrite(user, space) && status.mailbox) status.mailbox.waiting = []
    return c.json({ success: true, data: { ...status, can_manage: manager } })
  } catch (error) {
    return failure(c, error)
  }
})

/** Connects the mailbox or changes its settings after testing them; `{ paused }` alone pauses or resumes it. */
mailboxRoutes.put('/spaces/:id/mailbox', async (c) => {
  try {
    const space = managed(c)
    const input = await body(c)
    if (Object.keys(input).length === 1 && typeof input.paused === 'boolean') pauseMailbox(space.id, input.paused)
    else await saveMailbox(c.get('user'), space, input)
    return c.json({ success: true, data: { ...mailboxStatus(space.id, true), can_manage: true } })
  } catch (error) {
    return failure(c, error)
  }
})

mailboxRoutes.delete('/spaces/:id/mailbox', (c) => {
  try {
    disconnectMailbox(managed(c).id)
    return c.json({ success: true })
  } catch (error) {
    return failure(c, error)
  }
})

/** Tries a login without saving anything. */
mailboxRoutes.post('/spaces/:id/mailbox/test', async (c) => {
  try {
    const space = managed(c)
    if (!keepsCandidates(space.id)) throw new MailboxProblem('only a recruiting desk receives applications by email')
    const input = await body(c)
    const password = typeof input.password === 'string' ? input.password : ''
    if (!password || password.length > 500) throw new MailboxProblem('enter the app password')
    return c.json({ success: true, data: await testConnection(readSettings(input), password) })
  } catch (error) {
    return failure(c, error)
  }
})

/** Reads new mail now. It runs in the background; the status says when it is done. */
mailboxRoutes.post('/spaces/:id/mailbox/sync', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) throw new MailboxProblem('you can only view this desk', 403)
    const status = mailboxStatus(space.id, false)
    if (!status.mailbox) throw new MailboxProblem('no mailbox is connected', 404)
    if (status.mailbox.state === 'paused') throw new MailboxProblem('the mailbox is paused', 409)
    void syncMailbox(space.id).catch((error: unknown) => console.error('ebox mailbox sync failed:', error))
    return c.json({ success: true, data: { ...mailboxStatus(space.id, canManage(user, space)), can_manage: canManage(user, space) } })
  } catch (error) {
    return failure(c, error)
  }
})

/** What happened to each message read lately: senders and subjects, so only for managers. */
mailboxRoutes.get('/spaces/:id/mailbox/log', (c) => {
  try {
    const space = managed(c)
    return c.json({ success: true, data: mailboxLog(space.id) })
  } catch (error) {
    return failure(c, error)
  }
})
