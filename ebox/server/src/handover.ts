import { boxOf, boxRoles, DRAFT, dueDate, findTask, reassign, setBoxRoles, spaceTasks, taskEvents } from './box.ts'
import { moveDelegation, standInsHeldBy } from './delegation.ts'
import { memberTeamRoles, setMemberTeamRoles, teamRoles } from './roles.ts'
import { db } from './store.ts'

/**
 * Handing over someone's work when they leave or change jobs. A handover
 * lists everything they hold across the team: open tasks they are assigned,
 * the roles they play in Boxes and in the team, the Spaces they manage, and
 * the people they stand in for.
 * Each item gets a successor and a note on where it stands; the successor
 * accepts items one by one, and only then does the work move. Items nobody
 * accepted stay open, so nothing is lost by being forwarded.
 */

export type HandoverItem = {
  id: number
  handover_id: string
  kind: 'task' | 'box_role' | 'team_role' | 'space' | 'stand_in'
  ref: string
  space_id: string | null
  space_name: string
  title: string
  detail: string
  note: string
  to_id: number | null
  to_name: string | null
  state: 'pending' | 'sent' | 'accepted'
  decided_at: number | null
}

export type Handover = {
  id: string
  workspace_id: number
  from_id: number
  from_name: string
  reason: string
  state: 'open' | 'closed'
  created_by_name: string
  created_at: number
}

export class HandoverProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

type Who = { id: number; name: string; admin: boolean }

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS handovers (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      from_id INTEGER NOT NULL,
      from_name TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'open',
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS handover_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handover_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      space_id TEXT,
      space_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      to_id INTEGER,
      to_name TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      decided_at INTEGER,
      UNIQUE (handover_id, kind, ref)
    );
  `)
  ready = true
  return database
}

type SpaceRow = { id: string; name: string; created_by: number }

function teamSpaces(workspaceId: number): SpaceRow[] {
  return store().prepare('SELECT id, name, created_by FROM spaces WHERE workspace_id = ? AND archived = 0').all(workspaceId) as SpaceRow[]
}

/** Where a task stands, as a first note the person handing over corrects: stage, due date, and the last thing that happened. */
function standing(threadId: string): string {
  const task = findTask(threadId)
  if (!task) return ''
  const stage = boxOf(task.space_id).definition.stages.find((item) => item.id === task.stage)?.label ?? task.stage
  const last = taskEvents(threadId, 1)[0]
  return [stage, task.due_at ? `≤ ${dueDate(task.due_at)}` : '', last ? `${last.actor_name}: ${last.action}${last.detail ? ` ${last.detail}` : ''}`.slice(0, 160) : '']
    .filter(Boolean)
    .join(' · ')
}

/** Everything `fromId` holds in the team now, as items not yet in the handover. */
function gather(handover: Handover): void {
  const insert = store().prepare(
    'INSERT OR IGNORE INTO handover_items (handover_id, kind, ref, space_id, space_name, title, detail, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  )
  const spaces = teamSpaces(handover.workspace_id)
  for (const space of spaces) {
    const definition = boxOf(space.id).definition
    for (const task of spaceTasks(space.id, 1000)) {
      if (task.stage === DRAFT || task.assignee_id !== handover.from_id) continue
      if (definition.stages.find((stage) => stage.id === task.stage)?.final) continue
      const note = standing(task.thread_id)
      insert.run(handover.id, 'task', task.thread_id, space.id, space.name, `#${task.number} ${task.title}`, note, note)
    }
    for (const row of boxRoles(space.id)) {
      if (row.user_id !== handover.from_id) continue
      const role = definition.roles.find((item) => item.id === row.role)
      insert.run(handover.id, 'box_role', `${space.id}:${row.role}`, space.id, space.name, role?.label ?? row.role, '', '')
    }
    const manager =
      space.created_by === handover.from_id ||
      store().prepare(`SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ? AND role = 'manager'`).get(space.id, handover.from_id) !== undefined
    if (manager) insert.run(handover.id, 'space', space.id, space.id, space.name, space.name, '', '')
  }
  const labels = new Map(teamRoles(handover.workspace_id).map((role) => [role.id, role.label]))
  for (const role of memberTeamRoles(handover.workspace_id, handover.from_id)) {
    insert.run(handover.id, 'team_role', role, null, '', labels.get(role) ?? role, '', '')
  }
  for (const duty of standInsHeldBy(handover.workspace_id, handover.from_id)) {
    insert.run(handover.id, 'stand_in', duty.id, null, '', duty.from_name, `${duty.starts} – ${duty.ends}${duty.note ? ` · ${duty.note}` : ''}`, '')
  }
}

export function handoverItems(id: string): HandoverItem[] {
  return store().prepare('SELECT * FROM handover_items WHERE handover_id = ? ORDER BY kind, id').all(id) as HandoverItem[]
}

function findHandover(workspaceId: number, id: string): Handover {
  const row = store().prepare('SELECT * FROM handovers WHERE id = ? AND workspace_id = ?').get(id, workspaceId) as Handover | undefined
  if (!row) throw new HandoverProblem('handover not found', 404)
  return row
}

const mayRun = (who: Who, handover: Handover) => who.admin || who.id === handover.from_id

/**
 * Opens a handover of `from`'s work, or refreshes the open one with what
 * they took on since. Team admins open anyone's; people open their own.
 */
export function startHandover(workspaceId: number, who: Who, from: { id: number; name: string }, reason: unknown): Handover {
  if (!who.admin && who.id !== from.id) throw new HandoverProblem('only a team admin hands over someone else’s work', 403)
  const open = store().prepare(`SELECT * FROM handovers WHERE workspace_id = ? AND from_id = ? AND state = 'open'`).get(workspaceId, from.id) as Handover | undefined
  const handover: Handover = open ?? {
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    from_id: from.id,
    from_name: from.name,
    reason: typeof reason === 'string' ? reason.trim().slice(0, 300) : '',
    state: 'open',
    created_by_name: who.name,
    created_at: Date.now(),
  }
  if (!open) {
    store()
      .prepare('INSERT INTO handovers (id, workspace_id, from_id, from_name, reason, state, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(handover.id, workspaceId, from.id, from.name, handover.reason, 'open', who.name, handover.created_at)
  }
  gather(handover)
  return handover
}

/** The team's handovers a person may see: admins all, others those they hand over or receive from. */
export function visibleHandovers(workspaceId: number, who: Who): (Handover & { items: HandoverItem[] })[] {
  const rows = store().prepare('SELECT * FROM handovers WHERE workspace_id = ? ORDER BY state, created_at DESC LIMIT 50').all(workspaceId) as Handover[]
  return rows
    .map((handover) => ({ ...handover, items: handoverItems(handover.id) }))
    .filter((handover) => who.admin || handover.from_id === who.id || handover.items.some((item) => item.to_id === who.id))
    .map((handover) => (who.admin || handover.from_id === who.id ? handover : { ...handover, items: handover.items.filter((item) => item.to_id === who.id) }))
}

/** Names a successor and a note for items not yet accepted. */
export function assignItems(workspaceId: number, who: Who, id: string, itemIds: number[], to: { id: number; name: string } | null, note?: unknown): HandoverItem[] {
  const handover = findHandover(workspaceId, id)
  if (!mayRun(who, handover)) throw new HandoverProblem('only a team admin or the person handing over assigns items', 403)
  if (handover.state !== 'open') throw new HandoverProblem('this handover is closed', 409)
  if (to && to.id === handover.from_id) throw new HandoverProblem('choose someone else to take it over')
  const update = store().prepare(
    `UPDATE handover_items SET to_id = ?, to_name = ?, state = ?, note = COALESCE(?, note) WHERE id = ? AND handover_id = ? AND state != 'accepted'`
  )
  for (const itemId of itemIds) {
    update.run(to?.id ?? null, to?.name ?? null, to ? 'sent' : 'pending', typeof note === 'string' ? note.trim().slice(0, 1000) : null, itemId, id)
  }
  return handoverItems(id)
}

/**
 * The successor accepts items, or sends them back. Accepting moves the work:
 * the task's assignee, the Box or team role, the Space's manager role, or the
 * stand-in duty.
 * When every item is accepted the handover closes.
 */
export function answerItems(workspaceId: number, who: Who, id: string, itemIds: number[], accept: boolean): HandoverItem[] {
  const handover = findHandover(workspaceId, id)
  const items = handoverItems(id).filter((item) => itemIds.includes(item.id))
  for (const item of items) {
    if (item.to_id !== who.id || item.state !== 'sent') throw new HandoverProblem('this item is not waiting for you', 403)
  }
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    for (const item of items) {
      if (!accept) {
        database.prepare(`UPDATE handover_items SET state = 'pending', to_id = NULL, to_name = NULL WHERE id = ?`).run(item.id)
        continue
      }
      const actor = { id: who.id, name: who.name }
      if (item.kind === 'task') {
        const task = findTask(item.ref)
        if (task) reassign(task, { id: who.id, name: who.name }, actor, `${handover.from_name} → ${who.name}${item.note ? ` · ${item.note}` : ''}`)
      } else if (item.kind === 'box_role' && item.space_id) {
        const role = item.ref.slice(item.space_id.length + 1)
        const held = boxRoles(item.space_id)
        setBoxRoles(item.space_id, who.id, [...held.filter((row) => row.user_id === who.id).map((row) => row.role), role])
        setBoxRoles(item.space_id, handover.from_id, held.filter((row) => row.user_id === handover.from_id && row.role !== role).map((row) => row.role))
      } else if (item.kind === 'team_role') {
        setMemberTeamRoles(workspaceId, who.id, [...new Set([...memberTeamRoles(workspaceId, who.id), item.ref])])
        setMemberTeamRoles(workspaceId, handover.from_id, memberTeamRoles(workspaceId, handover.from_id).filter((role) => role !== item.ref))
      } else if (item.kind === 'stand_in') {
        moveDelegation(workspaceId, item.ref, actor)
      } else if (item.kind === 'space' && item.space_id) {
        database
          .prepare(`INSERT INTO space_members (space_id, user_id, role) VALUES (?, ?, 'manager') ON CONFLICT (space_id, user_id) DO UPDATE SET role = 'manager'`)
          .run(item.space_id, who.id)
      }
      database.prepare(`UPDATE handover_items SET state = 'accepted', decided_at = ? WHERE id = ?`).run(Date.now(), item.id)
    }
    const left = database.prepare(`SELECT COUNT(*) AS n FROM handover_items WHERE handover_id = ? AND state != 'accepted'`).get(id) as { n: number }
    if (left.n === 0) database.prepare(`UPDATE handovers SET state = 'closed' WHERE id = ?`).run(id)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return handoverItems(id)
}

/** Closes a handover with items left open, such as when the person stays after all. */
export function closeHandover(workspaceId: number, who: Who, id: string): void {
  const handover = findHandover(workspaceId, id)
  if (!who.admin) throw new HandoverProblem('only a team admin closes a handover', 403)
  store().prepare(`UPDATE handovers SET state = 'closed' WHERE id = ?`).run(handover.id)
}

