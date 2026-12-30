import type { GatewayUser } from './gateway.ts'
import { db, findThread, spaceThreads } from './store.ts'
import type { Thread } from './store.ts'

/**
 * A Space is where a team works toward one goal: its members start tasks
 * (threads) there, everyone with access sees and writes in them, and they
 * share one folder of files the agent can search. A Space belongs to its
 * workspace, so members who leave the team lose access to it.
 */

export type SpaceVisibility = 'workspace' | 'members'

export type Space = {
  id: string
  workspace_id: number
  name: string
  goal: string
  visibility: SpaceVisibility
  created_by: number
  created_at: number
  updated_at: number
}

/** Desks for everyday requests, whose complete requests go to their approver at once; elsewhere people discuss first. */
const DIRECT_TEMPLATES = ['leave', 'expenses', 'vehicles']

const COLUMNS = 'id, workspace_id, name, goal, visibility, created_by, created_at, updated_at'
export const MAX_SPACE_MEMBERS = 200

export class SpaceProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

/**
 * The team's rulebook: one folder of company rules that several desks follow. It is stored as a Space so
 * its files have versions, readers, and prepared changes like any other, but it is not a desk: `archived`
 * 2 keeps it out of every list of desks. Nobody created it, so only the team's admins manage it.
 */
const RULEBOOK = 2
export const RULEBOOK_NAME = 'Company rules'
export const isRulebook = (space: Pick<Space, 'created_by'>): boolean => space.created_by === 0

export function findRulebook(workspaceId: number): Space | undefined {
  return db().prepare(`SELECT ${COLUMNS} FROM spaces WHERE workspace_id = ? AND archived = ${RULEBOOK}`).get(workspaceId) as Space | undefined
}

export function rulebookOf(workspaceId: number): Space {
  const now = Date.now()
  db()
    .prepare(`INSERT INTO spaces (${COLUMNS}, archived) SELECT ?, ?, ?, '', 'workspace', 0, ?, ?, ${RULEBOOK} WHERE NOT EXISTS (SELECT 1 FROM spaces WHERE workspace_id = ? AND archived = ${RULEBOOK})`)
    .run(crypto.randomUUID(), workspaceId, RULEBOOK_NAME, now, now, workspaceId)
  return findRulebook(workspaceId)!
}

/** The caller's active team, which every Space action needs. */
function teamOf(user: GatewayUser): { id: number; admin: boolean } {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) throw new SpaceProblem('join a team to use Spaces', 403)
  return { id: workspace.id, admin: workspace.role === 'admin' }
}

/** A Space member's role: managers change the Space and its Box, members work in it, viewers only read. */
export type SpaceRole = 'manager' | 'member' | 'viewer'
export const SPACE_ROLES: readonly SpaceRole[] = ['manager', 'member', 'viewer']

let rolesReady = false
function memberTable() {
  const database = db()
  if (rolesReady) return database
  const columns = database.prepare('PRAGMA table_info(space_members)').all() as { name: string }[]
  if (!columns.some((column) => column.name === 'role')) {
    database.exec(`ALTER TABLE space_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'`)
  }
  rolesReady = true
  return database
}

export function spaceMembers(spaceId: string): number[] {
  const rows = db().prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId) as { user_id: number }[]
  return rows.map((row) => row.user_id)
}

export function canSee(user: GatewayUser, space: Space): boolean {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1 || workspace.id !== space.workspace_id) return false
  if (space.visibility === 'workspace' || workspace.role === 'admin' || space.created_by === user.id) return true
  return spaceMembers(space.id).includes(user.id)
}

/**
 * The caller's role in a Space, or null when they cannot see it. Its creator
 * and the team's admins always manage it; everyone else has the role a
 * manager gave them, or `member` in a Space open to the whole team.
 */
export function spaceRole(user: GatewayUser, space: Space): SpaceRole | null {
  if (!canSee(user, space)) return null
  if (space.created_by === user.id || user.workspace?.role === 'admin') return 'manager'
  if (isRulebook(space)) return 'viewer'
  const row = memberTable().prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(space.id, user.id) as
    | { role: SpaceRole }
    | undefined
  return row?.role ?? 'member'
}

/** Managers rename, share, and archive a Space, and publish its Box. */
export function canManage(user: GatewayUser, space: Space): boolean {
  return spaceRole(user, space) === 'manager'
}

/** Viewers read a Space; everyone else may write in it. */
export function canWrite(user: GatewayUser, space: Space): boolean {
  const role = spaceRole(user, space)
  return role === 'manager' || role === 'member'
}

export type SpacePerson = { user_id: number; role: SpaceRole }

export function spacePeople(spaceId: string): SpacePerson[] {
  return memberTable().prepare('SELECT user_id, role FROM space_members WHERE space_id = ? ORDER BY rowid').all(spaceId) as SpacePerson[]
}

/**
 * A manager sets one person's role, or removes them with null. In a Space
 * for chosen members that also grants or removes access. The creator stays
 * a manager. `teamIds` are the team's members, from the gateway.
 */
export function setSpacePerson(user: GatewayUser, space: Space, userId: number, role: SpaceRole | null, teamIds: number[]): void {
  if (!canManage(user, space)) throw new SpaceProblem('only the space’s managers change its people', 403)
  if (userId === space.created_by) throw new SpaceProblem('the space’s creator is always a manager')
  if (role !== null && !SPACE_ROLES.includes(role)) throw new SpaceProblem('invalid role')
  if (role !== null && !teamIds.includes(userId)) throw new SpaceProblem('that person is not in your team')
  const database = memberTable()
  if (role === null) {
    database.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(space.id, userId)
    return
  }
  database
    .prepare('INSERT INTO space_members (space_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (space_id, user_id) DO UPDATE SET role = excluded.role')
    .run(space.id, userId, role)
}

/** The Space's managers by ID, for overdue reminders. Team admins are not known here. */
export function spaceManagers(space: { id: string; created_by: number }): number[] {
  const rows = memberTable().prepare(`SELECT user_id FROM space_members WHERE space_id = ? AND role = 'manager'`).all(space.id) as { user_id: number }[]
  return [...new Set([space.created_by, ...rows.map((row) => row.user_id)])]
}

export function getSpace(user: GatewayUser, id: string): Space {
  const space = db().prepare(`SELECT ${COLUMNS} FROM spaces WHERE id = ? AND archived = 0`).get(id) as Space | undefined
  if (!space || !canSee(user, space)) throw new SpaceProblem('space not found', 404)
  return space
}

/** Where a file lies: a desk, or the team's rulebook. Only the file routes take the rulebook; everything else works on desks. */
export function getFolder(user: GatewayUser, id: string): Space {
  const rulebook = user.workspace?.status === 1 ? findRulebook(user.workspace.id) : undefined
  return rulebook?.id === id ? rulebook : getSpace(user, id)
}

export function listSpaces(user: GatewayUser): Space[] {
  if (!user.workspace || user.workspace.status !== 1) return []
  const rows = db()
    .prepare(`SELECT ${COLUMNS} FROM spaces WHERE workspace_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 200`)
    .all(user.workspace.id) as Space[]
  return rows.filter((space) => canSee(user, space))
}

export type SpaceInput = { name?: unknown; goal?: unknown; visibility?: unknown; members?: unknown }

function readSpaceInput(input: SpaceInput, current?: Space) {
  const name = typeof input.name === 'string' ? input.name.trim() : (current?.name ?? '')
  if (!name || Array.from(name).length > 80) throw new SpaceProblem('space name must be 1 to 80 characters')
  const goal = typeof input.goal === 'string' ? input.goal.trim() : (current?.goal ?? '')
  if (Array.from(goal).length > 2000) throw new SpaceProblem('the goal is longer than 2000 characters')
  const visibility = input.visibility ?? current?.visibility ?? 'workspace'
  if (visibility !== 'workspace' && visibility !== 'members') throw new SpaceProblem('invalid visibility')
  let members: number[] | undefined
  if (input.members !== undefined) {
    if (!Array.isArray(input.members) || input.members.length > MAX_SPACE_MEMBERS) {
      throw new SpaceProblem('invalid members')
    }
    members = [...new Set(input.members.filter((id): id is number => Number.isSafeInteger(id) && id > 0))]
  }
  return { name, goal, visibility: visibility as SpaceVisibility, members }
}

/** Keeps the roles of people who stay, adds newcomers as members, and removes the rest. */
function setMembers(spaceId: string, members: number[]): void {
  const database = memberTable()
  const keep = new Set(members)
  for (const person of spacePeople(spaceId)) {
    if (!keep.has(person.user_id)) database.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(spaceId, person.user_id)
  }
  const insert = database.prepare('INSERT INTO space_members (space_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING')
  for (const id of members) insert.run(spaceId, id)
}

/**
 * Members are the team's user IDs the creator picked; the gateway owns the
 * team's roster, so IDs of people outside it only ever grant them nothing,
 * since every access also checks the caller's team.
 */
export function createSpace(user: GatewayUser, input: SpaceInput): Space {
  const team = teamOf(user)
  const { name, goal, visibility, members } = readSpaceInput(input)
  const now = Date.now()
  const space: Space = {
    id: crypto.randomUUID(),
    workspace_id: team.id,
    name,
    goal,
    visibility,
    created_by: user.id,
    created_at: now,
    updated_at: now,
  }
  db()
    .prepare(`INSERT INTO spaces (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(space.id, space.workspace_id, name, goal, visibility, user.id, now, now)
  setMembers(space.id, [...new Set([user.id, ...(members ?? [])])])
  return space
}

export function updateSpace(user: GatewayUser, id: string, input: SpaceInput): Space {
  const space = getSpace(user, id)
  if (!canManage(user, space)) throw new SpaceProblem('only the space’s creator or a team admin can change it', 403)
  const { name, goal, visibility, members } = readSpaceInput(input, space)
  db()
    .prepare('UPDATE spaces SET name = ?, goal = ?, visibility = ?, updated_at = ? WHERE id = ?')
    .run(name, goal, visibility, Date.now(), id)
  // In a Space open to the team, its people only carry roles, which the people list manages.
  if (members && visibility === 'members') setMembers(id, [...new Set([space.created_by, ...members])])
  return getSpace(user, id)
}

export function archiveSpace(user: GatewayUser, id: string): void {
  const space = getSpace(user, id)
  if (!canManage(user, space)) throw new SpaceProblem('only the space’s creator or a team admin can change it', 403)
  db().prepare('UPDATE spaces SET archived = 1, updated_at = ? WHERE id = ?').run(Date.now(), id)
}

/** Archived Spaces the caller may bring back: ones they created, or all of the team's for its admins. */
export function archivedSpaces(user: GatewayUser): Space[] {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) return []
  const rows = db()
    .prepare(`SELECT ${COLUMNS} FROM spaces WHERE workspace_id = ? AND archived = 1 ORDER BY updated_at DESC LIMIT 200`)
    .all(workspace.id) as Space[]
  return rows.filter((space) => workspace.role === 'admin' || space.created_by === user.id)
}

export function restoreSpace(user: GatewayUser, id: string): void {
  if (!archivedSpaces(user).some((space) => space.id === id)) throw new SpaceProblem('space not found', 404)
  db().prepare('UPDATE spaces SET archived = 0, updated_at = ? WHERE id = ?').run(Date.now(), id)
}

let directReady = false
function directTable() {
  const database = db()
  if (!directReady) {
    database.exec('CREATE TABLE IF NOT EXISTS space_direct (space_id TEXT PRIMARY KEY, direct INTEGER NOT NULL)')
    directReady = true
  }
  return database
}

/** Whether a complete request on this desk is submitted without a card to confirm: as its managers set it, else by its template. */
export function submitsDirectly(spaceId: string, template: string | undefined): boolean {
  const row = directTable().prepare('SELECT direct FROM space_direct WHERE space_id = ?').get(spaceId) as { direct: number } | undefined
  return row ? row.direct === 1 : DIRECT_TEMPLATES.includes(template ?? '')
}

export function setDirect(user: GatewayUser, space: Space, direct: boolean): void {
  if (!canManage(user, space)) throw new SpaceProblem('only the space’s creator or a team admin can change it', 403)
  directTable()
    .prepare('INSERT INTO space_direct (space_id, direct) VALUES (?, ?) ON CONFLICT (space_id) DO UPDATE SET direct = excluded.direct')
    .run(space.id, direct ? 1 : 0)
}

export function touchSpace(id: string): void {
  db().prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(Date.now(), id)
}

/**
 * A thread the user may open: their own private thread, or any thread in a
 * Space they can see. Space threads belong to the team, so they stay with
 * the Space when their starter leaves.
 */
export function threadFor(user: GatewayUser, id: string): Thread | undefined {
  const thread = findThread(id)
  if (!thread) return undefined
  if (!thread.space_id) return thread.user_id === user.id ? thread : undefined
  try {
    getSpace(user, thread.space_id)
    return thread
  } catch {
    return undefined
  }
}

const BOOKKEEPING = ['create', 'edit', 'suggest', 'dismiss', 'draft', 'confirm', 'reminder', 'overdue', 'return', 'withdraw_file']

/** Whether anyone moved the task between stages: any Box event beyond creating and editing it. */
function actedOn(threadId: string): boolean {
  try {
    const row = db()
      .prepare(`SELECT 1 FROM task_events WHERE thread_id = ? AND action NOT IN (${BOOKKEEPING.map(() => '?').join(', ')}) LIMIT 1`)
      .get(threadId, ...BOOKKEEPING)
    return row !== undefined
  } catch {
    return false
  }
}

/** A thread's starter renames it, on a desk only until someone has acted on it there; whoever manages the desk always may. */
export function canRenameThread(user: GatewayUser, thread: Thread): boolean {
  if (!thread.space_id) return thread.user_id === user.id
  if (thread.user_id === user.id && !actedOn(thread.id)) return true
  try {
    return canManage(user, getSpace(user, thread.space_id))
  } catch {
    return false
  }
}

/** Once a task has moved, its conversation is the team's record, and nobody deletes it: deleting it would take the task, such as an approved pay run, off the desk. */
export const canDeleteThread = (user: GatewayUser, thread: Thread): boolean => canRenameThread(user, thread) && !isRecord(thread)

export const isRecord = (thread: Thread): boolean => thread.space_id !== null && actedOn(thread.id)

export { spaceThreads }
