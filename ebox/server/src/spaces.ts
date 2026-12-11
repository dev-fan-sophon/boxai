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

const COLUMNS = 'id, workspace_id, name, goal, visibility, created_by, created_at, updated_at'
export const MAX_SPACE_MEMBERS = 200

export class SpaceProblem extends Error {
  readonly status: 400 | 403 | 404
  constructor(message: string, status: 400 | 403 | 404 = 400) {
    super(message)
    this.status = status
  }
}

/** The caller's active team, which every Space action needs. */
function teamOf(user: GatewayUser): { id: number; admin: boolean } {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) throw new SpaceProblem('join a team to use Spaces', 403)
  return { id: workspace.id, admin: workspace.role === 'admin' }
}

export function spaceMembers(spaceId: string): number[] {
  const rows = db().prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId) as { user_id: number }[]
  return rows.map((row) => row.user_id)
}

function canSee(user: GatewayUser, space: Space): boolean {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1 || workspace.id !== space.workspace_id) return false
  if (space.visibility === 'workspace' || workspace.role === 'admin' || space.created_by === user.id) return true
  return spaceMembers(space.id).includes(user.id)
}

/** The creator and the team's admins rename, share, and archive a Space. */
export function canManage(user: GatewayUser, space: Space): boolean {
  return canSee(user, space) && (space.created_by === user.id || user.workspace?.role === 'admin')
}

export function getSpace(user: GatewayUser, id: string): Space {
  const space = db().prepare(`SELECT ${COLUMNS} FROM spaces WHERE id = ? AND archived = 0`).get(id) as Space | undefined
  if (!space || !canSee(user, space)) throw new SpaceProblem('space not found', 404)
  return space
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

function setMembers(spaceId: string, members: number[]): void {
  const database = db()
  database.prepare('DELETE FROM space_members WHERE space_id = ?').run(spaceId)
  const insert = database.prepare('INSERT INTO space_members (space_id, user_id) VALUES (?, ?)')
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
  if (members) setMembers(id, [...new Set([space.created_by, ...members])])
  return getSpace(user, id)
}

export function archiveSpace(user: GatewayUser, id: string): void {
  const space = getSpace(user, id)
  if (!canManage(user, space)) throw new SpaceProblem('only the space’s creator or a team admin can change it', 403)
  db().prepare('UPDATE spaces SET archived = 1, updated_at = ? WHERE id = ?').run(Date.now(), id)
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

/** Only a thread's starter, or whoever manages its Space, deletes it. */
export function canDeleteThread(user: GatewayUser, thread: Thread): boolean {
  if (thread.user_id === user.id) return true
  if (!thread.space_id) return false
  try {
    return canManage(user, getSpace(user, thread.space_id))
  } catch {
    return false
  }
}

export { spaceThreads }
