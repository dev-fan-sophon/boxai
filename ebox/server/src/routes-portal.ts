import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { BoxProblem } from './box.ts'
import { config } from './config.ts'
import { teamMembers } from './gateway.ts'
import { confirmIntake, dismissIntake, intakePlaces, listIntake, startIntake } from './intake.ts'
import { askForJson } from './small-model.ts'
import {
  applyGrant,
  cancelGrant,
  claimGrants,
  currentAccess,
  GrantProblem,
  limitSet,
  readGrant,
  saveGrant,
  suggestAccess,
  teamGrants,
} from './member-suggest.ts'
import type { Arrival, Join } from './member-suggest.ts'
import { myRequests, portalFor, requestProfileChange } from './portal.ts'
import { bindingHints, bindRecord, findRecord, recordView } from './records.ts'
import { RoleProblem } from './roles.ts'
import { canManage, getSpace, SpaceProblem } from './spaces.ts'

/**
 * Routes for universal upload (intake), suggested member access, and the
 * employee's own page. Mounted on the authenticated /ebox-api app.
 */

export const portalRoutes = new Hono<AuthEnv>()

function failure(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof BoxProblem || error instanceof GrantProblem || error instanceof RoleProblem) {
    return c.json({ success: false, message: error.message }, error.status)
  }
  console.error('ebox portal route failed:', error)
  return c.json({ success: false, message: error instanceof Error ? error.message : 'request failed' }, 502)
}

const body = async (c: Context<AuthEnv>) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
const cookie = (c: Context<AuthEnv>) => c.req.header('cookie') ?? ''

/** The team with each member's email, which the gateway lists to every member. */
async function arrivals(c: Context<AuthEnv>): Promise<Arrival[]> {
  const team = await teamMembers(cookie(c), c.get('user').id)
  return team.map((member) => ({ user_id: member.user_id, email: (member as { email?: string }).email }))
}

/** Who joined through which invite link, from the team's audit log, which only admins read. */
async function joins(c: Context<AuthEnv>): Promise<Join[]> {
  if (config.demoCode || config.devUserId) return []
  const response = await fetch(`${config.gatewayBaseUrl}/api/workspace/audit?p=1&page_size=100`, {
    headers: { Cookie: cookie(c), 'BoxAI-User': String(c.get('user').id) },
    signal: AbortSignal.timeout(5000),
  }).catch(() => null)
  const result = (await response?.json().catch(() => null)) as { success?: boolean; data?: { items?: Record<string, unknown>[] | null } } | null
  if (!result?.success) return []
  return (result.data?.items ?? [])
    .filter((item) => item.action === 'member.join' && item.target_type === 'invite')
    .map((item) => ({ user_id: Number(item.actor_user_id), invite_id: Number(item.target_id), created_at: Number(item.created_at) }))
}

// ---------------------------------------------------------------------------
// Universal upload: the browser uploads with /uploads, then hands the upload here.

portalRoutes.get('/intake', (c) => c.json({ success: true, data: listIntake(c.get('user')) }))

portalRoutes.get('/intake/places', (c) => c.json({ success: true, data: intakePlaces(c.get('user')) }))

portalRoutes.post('/intake', async (c) => {
  try {
    const input = await body(c)
    return c.json({ success: true, data: startIntake(c.get('user'), input.attachment_id) })
  } catch (error) {
    return failure(c, error)
  }
})

portalRoutes.post('/intake/:id/confirm', async (c) => {
  try {
    const input = await body(c)
    return c.json({ success: true, data: await confirmIntake(c.get('user'), c.req.param('id'), input) })
  } catch (error) {
    return failure(c, error)
  }
})

portalRoutes.post('/intake/:id/dismiss', (c) => {
  try {
    dismissIntake(c.get('user'), c.req.param('id'))
    return c.json({ success: true })
  } catch (error) {
    return failure(c, error)
  }
})

// ---------------------------------------------------------------------------
// Suggested access for a member or an invitee

portalRoutes.post('/team/suggest-access', async (c) => {
  try {
    const user = c.get('user')
    const input = await body(c)
    const suggestion = await suggestAccess(user, input.text, askForJson)
    const userId = Number(input.user_id)
    const current = Number.isSafeInteger(userId) && userId > 0 && user.workspace ? currentAccess(user.workspace.id, userId) : null
    return c.json({ success: true, data: { suggestion, current } })
  } catch (error) {
    return failure(c, error)
  }
})

/** Waiting and applied grants; grants whose person has joined are applied on the way. */
portalRoutes.get('/team/grants', async (c) => {
  try {
    const user = c.get('user')
    const workspace = user.workspace
    if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') return c.json({ success: false, message: 'only the team’s admins give access' }, 403)
    const applied = claimGrants(workspace.id, await arrivals(c), await joins(c))
    return c.json({ success: true, data: { grants: teamGrants(workspace.id), applied: applied.map((grant) => grant.id) } })
  } catch (error) {
    return failure(c, error)
  }
})

/** Confirms a grant: applied at once to a member (`user_id`), or kept for an invite link or email. */
portalRoutes.post('/team/grants', async (c) => {
  try {
    const user = c.get('user')
    const input = await body(c)
    const userId = Number(input.user_id)
    if (Number.isSafeInteger(userId) && userId > 0) {
      const workspace = user.workspace
      if (!workspace) return c.json({ success: false, message: 'join a team first' }, 403)
      const team = await teamMembers(cookie(c), user.id)
      applyGrant(user, userId, readGrant(workspace.id, input.grant), team.map((member) => member.user_id))
      return c.json({ success: true, data: { applied: true } })
    }
    return c.json({ success: true, data: { applied: false, grant: saveGrant(user, input as Parameters<typeof saveGrant>[1]) } })
  } catch (error) {
    return failure(c, error)
  }
})

portalRoutes.delete('/team/grants/:id', (c) => {
  try {
    cancelGrant(c.get('user'), c.req.param('id'))
    return c.json({ success: true })
  } catch (error) {
    return failure(c, error)
  }
})

/** The browser set the applied grant's monthly limit on the gateway. */
portalRoutes.post('/team/grants/:id/limit', (c) => {
  try {
    limitSet(c.get('user'), c.req.param('id'))
    return c.json({ success: true })
  } catch (error) {
    return failure(c, error)
  }
})

// ---------------------------------------------------------------------------
// The employee's own page

portalRoutes.get('/me/portal', async (c) => {
  try {
    const user = c.get('user')
    // A grant kept for this person's email applies when they first open their page.
    if (user.workspace?.status === 1) claimGrants(user.workspace.id, await arrivals(c).catch(() => []), [])
    return c.json({ success: true, data: portalFor(user) })
  } catch (error) {
    return failure(c, error)
  }
})

portalRoutes.get('/me/profile-requests', (c) => c.json({ success: true, data: myRequests(c.get('user')) }))

portalRoutes.post('/me/profile-requests', async (c) => {
  try {
    return c.json({ success: true, data: await requestProfileChange(c.get('user'), await body(c)) })
  } catch (error) {
    return failure(c, error)
  }
})

/** Says whose record this is (`user_id`, or null to unbind); managers only. */
portalRoutes.put('/spaces/:id/records/:recordId/bind', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const record = findRecord(space.id, c.req.param('recordId'))
    if (!record) return c.json({ success: false, message: 'record not found' }, 404)
    const input = await body(c)
    const userId = input.user_id === null ? null : Number(input.user_id)
    if (userId !== null && !(Number.isSafeInteger(userId) && userId > 0)) return c.json({ success: false, message: 'invalid user' }, 400)
    const team = await teamMembers(cookie(c), user.id)
    const bound = bindRecord(user, space, record, userId, team.map((member) => member.user_id))
    return c.json({ success: true, data: recordView(user, space, bound) })
  } catch (error) {
    return failure(c, error)
  }
})

/** Records that look like team members, by email, phone, or name, for a manager to bind with one tap. */
portalRoutes.get('/spaces/:id/record-bindings', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canManage(user, space)) return c.json({ success: false, message: 'only the Space’s managers bind records' }, 403)
    const team = await teamMembers(cookie(c), user.id)
    const members = team.map((member) => ({ user_id: member.user_id, email: (member as { email?: string }).email, name: member.display_name || member.username }))
    return c.json({ success: true, data: bindingHints(space.id, members) })
  } catch (error) {
    return failure(c, error)
  }
})
