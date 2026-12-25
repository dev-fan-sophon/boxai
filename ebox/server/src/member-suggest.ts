import type { GatewayUser } from './gateway.ts'
import type { Ask } from './small-model.ts'
import { memberTeamRoles, PRESET_ROLES, roleId, RoleProblem, setMemberTeamRoles, setTeamRoles, teamRoles } from './roles.ts'
import type { TeamRole } from './roles.ts'
import { boxOf } from './box.ts'
import { setSpacePerson, spacePeople, SPACE_ROLES, SpaceProblem } from './spaces.ts'
import type { Space, SpaceRole } from './spaces.ts'
import { db } from './store.ts'

/**
 * An admin describes a person in a sentence ("Lan, recruiting for local
 * hiring, should not see payroll") and Ebox suggests their team roles, their
 * access to each Space, and a monthly spending limit. The admin confirms it
 * with one tap. For someone who has not joined yet, the confirmed grant waits
 * on their invite link (or email) and is applied the first time they appear
 * in the team.
 */

/** A Space's access in a grant: a Space role, or `none` to keep them out of a Space for chosen members. */
export type SpaceAccess = { space_id: string; role: SpaceRole | 'none' }

export type Grant = {
  team_roles: string[]
  /** Roles the team does not define yet, added with the grant. */
  new_roles: TeamRole[]
  spaces: SpaceAccess[]
  /** Dollars per month; 0 is no limit. The browser sets it on the gateway. */
  monthly_limit_usd: number
}

export type AccessSuggestion = Grant & {
  name: string
  email: string
  reason: string
  /** Spaces open to the whole team that the sentence wanted to keep the person out of. */
  open_spaces: string[]
}

export class GrantProblem extends Error {
  readonly status: 400 | 403 | 404
  constructor(message: string, status: 400 | 403 | 404 = 400) {
    super(message)
    this.status = status
  }
}

function adminTeam(user: GatewayUser): number {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') throw new GrantProblem('only the team’s admins give access', 403)
  return workspace.id
}

function teamSpaces(workspaceId: number): Space[] {
  return db()
    .prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE workspace_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 200')
    .all(workspaceId) as Space[]
}

const SYSTEM = `You help a company admin give a person the right access in their team's workspace.
The admin describes the person in one sentence. Reply with only JSON:
{"name": "<the person's name, if given>", "email": "<email, if given>", "team_roles": ["<role id>"], "new_role": "<label of one new role the team needs, or empty>",
 "spaces": [{"space_id": "...", "role": "manager" | "member" | "viewer" | "none"}], "monthly_limit_usd": <number, 0 for no limit>, "reason": "<one short line, in the admin's language>"}
- Use team_roles ids from the list; propose new_role only when no listed role fits the job.
- List every Space: "member" to work there, "viewer" to read only, "manager" only when the sentence says they run it, "none" when they have no business there or the sentence says they must not see it (such as payroll or salaries).
- monthly_limit_usd is 0 unless the sentence names a budget or limit.`

/** The model's answer, kept to the team's roles and Spaces. */
export function readSuggestion(raw: string, workspaceId: number, spaces: Space[]): AccessSuggestion {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  let parsed: Record<string, unknown> = {}
  try {
    if (start !== -1 && end > start) parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    parsed = {}
  }
  const defined = teamRoles(workspaceId)
  const roles = new Set<string>()
  const newRoles: TeamRole[] = []
  for (const id of Array.isArray(parsed.team_roles) ? parsed.team_roles.map(String) : []) {
    if (defined.some((role) => role.id === id)) roles.add(id)
    // A common role the team has not added yet comes with the grant.
    const preset = PRESET_ROLES.find((role) => role.id === id)
    if (preset && !defined.some((role) => role.id === id) && !newRoles.some((role) => role.id === id)) {
      newRoles.push({ id, label: preset.label.vi })
      roles.add(id)
    }
  }
  const label = typeof parsed.new_role === 'string' ? parsed.new_role.trim().slice(0, 40) : ''
  if (label) {
    const id = roleId(label)
    if (!defined.some((role) => role.id === id) && !newRoles.some((role) => role.id === id)) newRoles.push({ id, label })
    roles.add(id)
  }
  const access: SpaceAccess[] = []
  for (const item of Array.isArray(parsed.spaces) ? (parsed.spaces as Record<string, unknown>[]) : []) {
    const space = spaces.find((candidate) => candidate.id === item?.space_id)
    const role = item?.role
    if (!space || access.some((known) => known.space_id === space.id)) continue
    if (role !== 'none' && !SPACE_ROLES.includes(role as SpaceRole)) continue
    access.push({ space_id: space.id, role: role as SpaceAccess['role'] })
  }
  const limit = typeof parsed.monthly_limit_usd === 'number' && Number.isFinite(parsed.monthly_limit_usd) ? Math.min(100_000, Math.max(0, parsed.monthly_limit_usd)) : 0
  return {
    name: typeof parsed.name === 'string' ? parsed.name.slice(0, 80) : '',
    email: typeof parsed.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(parsed.email) ? parsed.email.toLowerCase() : '',
    team_roles: [...roles],
    new_roles: newRoles,
    spaces: access,
    monthly_limit_usd: limit,
    reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 300) : '',
    open_spaces: access.filter((item) => item.role === 'none' && spaces.find((space) => space.id === item.space_id)?.visibility === 'workspace').map((item) => item.space_id),
  }
}

/** Asks the model for a grant from the admin's sentence. */
export async function suggestAccess(admin: GatewayUser, sentence: unknown, ask: Ask): Promise<AccessSuggestion> {
  const workspaceId = adminTeam(admin)
  const text = typeof sentence === 'string' ? sentence.trim() : ''
  if (!text || Array.from(text).length > 1000) throw new GrantProblem('describe the person in 1 to 1000 characters')
  const spaces = teamSpaces(workspaceId)
  const defined = teamRoles(workspaceId)
  const message = JSON.stringify({
    team_roles: [...defined, ...PRESET_ROLES.filter((preset) => !defined.some((role) => role.id === preset.id)).map((preset) => ({ id: preset.id, label: preset.label.en, not_added_yet: true }))],
    spaces: spaces.map((space) => {
      const definition = boxOf(space.id).definition
      return {
        id: space.id,
        name: space.name,
        goal: Array.from(space.goal).slice(0, 200).join(''),
        template: definition.template ?? null,
        records: definition.records?.label ?? null,
        private_fields: definition.records?.private ?? [],
      }
    }),
    sentence: text,
  })
  return readSuggestion(await ask(admin.id, SYSTEM, message), workspaceId, spaces)
}

/** A grant from the browser, after the admin may have changed it on the card. */
export function readGrant(workspaceId: number, input: unknown): Grant {
  if (!input || typeof input !== 'object') throw new GrantProblem('invalid grant')
  const body = input as Record<string, unknown>
  const spaces = teamSpaces(workspaceId)
  const newRoles: TeamRole[] = []
  for (const item of Array.isArray(body.new_roles) ? (body.new_roles as Record<string, unknown>[]) : []) {
    const label = typeof item?.label === 'string' ? item.label.trim().slice(0, 40) : ''
    if (!label) continue
    const id = typeof item.id === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(item.id) ? item.id : roleId(label)
    if (!newRoles.some((role) => role.id === id)) newRoles.push({ id, label })
  }
  const known = new Set([...teamRoles(workspaceId).map((role) => role.id), ...newRoles.map((role) => role.id)])
  const roles = Array.isArray(body.team_roles) ? [...new Set(body.team_roles.map(String))] : []
  const unknown = roles.find((role) => !known.has(role))
  if (unknown) throw new GrantProblem(`the team has no role ${unknown}`)
  const access: SpaceAccess[] = []
  for (const item of Array.isArray(body.spaces) ? (body.spaces as Record<string, unknown>[]) : []) {
    if (!spaces.some((space) => space.id === item?.space_id)) throw new GrantProblem('unknown Space')
    if (item.role !== 'none' && !SPACE_ROLES.includes(item.role as SpaceRole)) throw new GrantProblem('invalid Space role')
    access.push({ space_id: String(item.space_id), role: item.role as SpaceAccess['role'] })
  }
  const limit = Number(body.monthly_limit_usd ?? 0)
  if (!Number.isFinite(limit) || limit < 0 || limit > 100_000) throw new GrantProblem('invalid monthly limit')
  return { team_roles: roles, new_roles: newRoles, spaces: access, monthly_limit_usd: limit }
}

/**
 * Gives a team member a grant: adds the roles it creates, sets exactly its team roles, and
 * sets each Space's role. `none` removes them from a Space for chosen members; a Space open
 * to the whole team cannot hide itself from a member, so it is left alone there.
 */
export function applyGrant(admin: GatewayUser, userId: number, grant: Grant, teamIds: number[]): void {
  const workspaceId = adminTeam(admin)
  if (!teamIds.includes(userId)) throw new GrantProblem('that person is not in your team')
  const defined = teamRoles(workspaceId)
  const added = grant.new_roles.filter((role) => !defined.some((known) => known.id === role.id))
  if (added.length) setTeamRoles(workspaceId, [...defined, ...added])
  setMemberTeamRoles(workspaceId, userId, grant.team_roles)
  const spaces = teamSpaces(workspaceId)
  for (const item of grant.spaces) {
    const space = spaces.find((candidate) => candidate.id === item.space_id)
    if (!space || space.created_by === userId) continue
    if (item.role === 'none') {
      if (space.visibility === 'members') setSpacePerson(admin, space, userId, null, teamIds)
      continue
    }
    setSpacePerson(admin, space, userId, item.role, teamIds)
  }
}

/** What an admin sees of one person's access now, for the card's before and after. */
export function currentAccess(workspaceId: number, userId: number): { team_roles: string[]; spaces: SpaceAccess[] } {
  const spaces = teamSpaces(workspaceId)
  return {
    team_roles: memberTeamRoles(workspaceId, userId),
    spaces: spaces.map((space) => {
      const person = spacePeople(space.id).find((item) => item.user_id === userId)
      const role: SpaceAccess['role'] = space.created_by === userId ? 'manager' : (person?.role ?? (space.visibility === 'workspace' ? 'member' : 'none'))
      return { space_id: space.id, role }
    }),
  }
}

// ---------------------------------------------------------------------------
// Grants waiting for someone who has not joined yet

export type WaitingGrant = {
  id: string
  label: string
  invite_id: number | null
  email: string | null
  grant: Grant
  state: 'waiting' | 'applied' | 'cancelled'
  user_id: number | null
  /** Whether the browser still has to set the monthly limit on the gateway. */
  limit_pending: boolean
  created_by_name: string
  created_at: number
  applied_at: number | null
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS member_grants (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      invite_id INTEGER,
      email TEXT,
      "grant" TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'waiting',
      user_id INTEGER,
      limit_pending INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      applied_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS member_grants_workspace ON member_grants (workspace_id, state, created_at DESC);
  `)
  ready = true
  return database
}

type GrantRow = Omit<WaitingGrant, 'grant' | 'limit_pending'> & { grant: string; limit_pending: number; workspace_id: number; created_by: number }

const toGrant = (row: GrantRow): WaitingGrant => ({
  id: row.id,
  label: row.label,
  invite_id: row.invite_id,
  email: row.email,
  grant: JSON.parse(row.grant) as Grant,
  state: row.state,
  user_id: row.user_id,
  limit_pending: row.limit_pending === 1,
  created_by_name: row.created_by_name,
  created_at: row.created_at,
  applied_at: row.applied_at,
})

/** Keeps a confirmed grant for someone who has not joined, against their invite link or their email. */
export function saveGrant(admin: GatewayUser, input: { label?: unknown; invite_id?: unknown; email?: unknown; grant: unknown }): WaitingGrant {
  const workspaceId = adminTeam(admin)
  const grant = readGrant(workspaceId, input.grant)
  const inviteId = Number.isSafeInteger(input.invite_id) && (input.invite_id as number) > 0 ? (input.invite_id as number) : null
  const email = typeof input.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(input.email.trim()) ? input.email.trim().toLowerCase() : null
  if (inviteId === null && email === null) throw new GrantProblem('choose an invite link or give an email')
  const id = crypto.randomUUID()
  store()
    .prepare(
      `INSERT INTO member_grants (id, workspace_id, label, invite_id, email, "grant", created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, workspaceId, typeof input.label === 'string' ? input.label.slice(0, 80) : '', inviteId, email, JSON.stringify(grant), admin.id, admin.username, Date.now())
  return toGrant(store().prepare('SELECT * FROM member_grants WHERE id = ?').get(id) as GrantRow)
}

export function teamGrants(workspaceId: number): WaitingGrant[] {
  return (
    store()
      .prepare(`SELECT * FROM member_grants WHERE workspace_id = ? AND state != 'cancelled' ORDER BY created_at DESC LIMIT 100`)
      .all(workspaceId) as GrantRow[]
  ).map(toGrant)
}

export function cancelGrant(admin: GatewayUser, id: string): void {
  const workspaceId = adminTeam(admin)
  const result = store().prepare(`UPDATE member_grants SET state = 'cancelled' WHERE id = ? AND workspace_id = ? AND state = 'waiting'`).run(id, workspaceId)
  if (result.changes !== 1) throw new GrantProblem('no waiting grant', 404)
}

/** The browser set the grant's monthly limit on the gateway. */
export function limitSet(admin: GatewayUser, id: string): void {
  const workspaceId = adminTeam(admin)
  store().prepare('UPDATE member_grants SET limit_pending = 0 WHERE id = ? AND workspace_id = ?').run(id, workspaceId)
}

/** A team member as the gateway lists them, with the email it keeps. */
export type Arrival = { user_id: number; email?: string }
/** Someone joined through an invite link, from the team's audit log (seconds). */
export type Join = { user_id: number; invite_id: number; created_at: number }

/**
 * Applies waiting grants to people who have appeared in the team: the member with the
 * grant's email, or the first person who joined through its invite after it was made.
 * Each grant is applied once, as the admin who confirmed it.
 */
export function claimGrants(workspaceId: number, members: Arrival[], joins: Join[]): WaitingGrant[] {
  const database = store()
  const waiting = database.prepare(`SELECT * FROM member_grants WHERE workspace_id = ? AND state = 'waiting' ORDER BY created_at`).all(workspaceId) as GrantRow[]
  if (waiting.length === 0) return []
  const teamIds = members.map((member) => member.user_id)
  const claimed = new Set(
    (database.prepare(`SELECT user_id FROM member_grants WHERE workspace_id = ? AND state = 'applied'`).all(workspaceId) as { user_id: number }[]).map((row) => row.user_id)
  )
  const applied: WaitingGrant[] = []
  for (const row of waiting) {
    const byEmail = row.email ? members.find((member) => member.email?.toLowerCase() === row.email && !claimed.has(member.user_id)) : undefined
    const join = row.invite_id
      ? joins
          .filter((item) => item.invite_id === row.invite_id && item.created_at * 1000 >= row.created_at - 60_000 && !claimed.has(item.user_id) && teamIds.includes(item.user_id))
          .sort((a, b) => a.created_at - b.created_at)[0]
      : undefined
    const userId = byEmail?.user_id ?? join?.user_id
    if (userId === undefined) continue
    const admin: GatewayUser = {
      id: row.created_by,
      username: row.created_by_name,
      role: 1,
      group: 'default',
      workspace: { id: workspaceId, name: '', short_name: '', status: 1, role: 'admin' },
    }
    const grant = JSON.parse(row.grant) as Grant
    try {
      applyGrant(admin, userId, grant, teamIds)
    } catch (error) {
      // A role or Space removed since keeps the grant waiting for an admin to look at it.
      if (error instanceof GrantProblem || error instanceof RoleProblem || error instanceof SpaceProblem) {
        console.error(`grant ${row.id} could not be applied:`, error.message)
        continue
      }
      throw error
    }
    database
      .prepare(`UPDATE member_grants SET state = 'applied', user_id = ?, applied_at = ?, limit_pending = ? WHERE id = ?`)
      .run(userId, Date.now(), grant.monthly_limit_usd > 0 ? 1 : 0, row.id)
    claimed.add(userId)
    applied.push(toGrant(database.prepare('SELECT * FROM member_grants WHERE id = ?').get(row.id) as GrantRow))
  }
  return applied
}
