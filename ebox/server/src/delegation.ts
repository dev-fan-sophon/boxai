import { db } from './store.ts'

/**
 * A stand-in while someone is away: from `starts` to `ends` (Vietnam dates,
 * inclusive) the delegate may take every action the absent person could, in
 * every Space of the team. The history marks those actions "for" the absent
 * person, and either of them or a team admin ends it early.
 */

export type Delegation = {
  id: string
  workspace_id: number
  from_id: number
  from_name: string
  to_id: number
  to_name: string
  starts: string
  ends: string
  note: string
  created_by: string
  created_at: number
  revoked: number
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const today = (now = Date.now()) => new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

export class DelegationProblem extends Error {
  readonly status: 400 | 403 | 404
  constructor(message: string, status: 400 | 403 | 404 = 400) {
    super(message)
    this.status = status
  }
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS delegations (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      from_id INTEGER NOT NULL,
      from_name TEXT NOT NULL,
      to_id INTEGER NOT NULL,
      to_name TEXT NOT NULL,
      starts TEXT NOT NULL,
      ends TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS delegations_to ON delegations (workspace_id, to_id);
  `)
  ready = true
  return database
}

/** The people `userId` stands in for today. */
export function standingInFor(workspaceId: number, userId: number, now = Date.now()): { id: number; name: string }[] {
  const day = today(now)
  return (
    store()
      .prepare('SELECT from_id, from_name FROM delegations WHERE workspace_id = ? AND to_id = ? AND revoked = 0 AND starts <= ? AND ends >= ?')
      .all(workspaceId, userId, day, day) as { from_id: number; from_name: string }[]
  ).map((row) => ({ id: row.from_id, name: row.from_name }))
}

/** The team's delegations that have not ended, newest first. */
export function teamDelegations(workspaceId: number, now = Date.now()): Delegation[] {
  return store()
    .prepare('SELECT * FROM delegations WHERE workspace_id = ? AND revoked = 0 AND ends >= ? ORDER BY starts')
    .all(workspaceId, today(now)) as Delegation[]
}

export function addDelegation(
  workspaceId: number,
  creator: { id: number; name: string; admin: boolean },
  from: { id: number; name: string },
  to: { id: number; name: string },
  starts: unknown,
  ends: unknown,
  note: unknown
): Delegation {
  if (!creator.admin && creator.id !== from.id) throw new DelegationProblem('only the person who is away or a team admin sets a stand-in', 403)
  if (from.id === to.id) throw new DelegationProblem('choose someone else as the stand-in')
  if (typeof starts !== 'string' || typeof ends !== 'string' || !DATE.test(starts) || !DATE.test(ends)) throw new DelegationProblem('dates are YYYY-MM-DD')
  if (ends < starts) throw new DelegationProblem('the end is before the start')
  if (ends < today()) throw new DelegationProblem('the stand-in would already have ended')
  const delegation: Delegation = {
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    from_id: from.id,
    from_name: from.name,
    to_id: to.id,
    to_name: to.name,
    starts,
    ends,
    note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
    created_by: creator.name,
    created_at: Date.now(),
    revoked: 0,
  }
  store()
    .prepare(
      'INSERT INTO delegations (id, workspace_id, from_id, from_name, to_id, to_name, starts, ends, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(delegation.id, workspaceId, from.id, from.name, to.id, to.name, starts, ends, delegation.note, creator.name, delegation.created_at)
  return delegation
}

export function endDelegation(workspaceId: number, user: { id: number; admin: boolean }, id: string): void {
  const row = store().prepare('SELECT * FROM delegations WHERE id = ? AND workspace_id = ?').get(id, workspaceId) as Delegation | undefined
  if (!row) throw new DelegationProblem('not found', 404)
  if (!user.admin && user.id !== row.from_id && user.id !== row.to_id) throw new DelegationProblem('only the two people or a team admin end it', 403)
  store().prepare('UPDATE delegations SET revoked = 1 WHERE id = ?').run(id)
}

/** The stand-in duties `userId` holds for others that have not ended, so a handover can pass them on. */
export function standInsHeldBy(workspaceId: number, userId: number, now = Date.now()): Delegation[] {
  return store()
    .prepare('SELECT * FROM delegations WHERE workspace_id = ? AND to_id = ? AND revoked = 0 AND ends >= ? ORDER BY starts')
    .all(workspaceId, userId, today(now)) as Delegation[]
}

/** Passes a stand-in duty to someone else; handed to the absent person themselves, it simply ends. */
export function moveDelegation(workspaceId: number, id: string, to: { id: number; name: string }): void {
  const row = store().prepare('SELECT * FROM delegations WHERE id = ? AND workspace_id = ? AND revoked = 0').get(id, workspaceId) as Delegation | undefined
  if (!row) return
  if (row.from_id === to.id) store().prepare('UPDATE delegations SET revoked = 1 WHERE id = ?').run(id)
  else store().prepare('UPDATE delegations SET to_id = ?, to_name = ? WHERE id = ?').run(to.id, to.name, id)
}
