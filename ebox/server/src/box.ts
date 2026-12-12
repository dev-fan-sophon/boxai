import type { GatewayUser } from './gateway.ts'
import { canSee, spaceRole } from './spaces.ts'
import type { Space } from './spaces.ts'
import { memberTeamRoles, teamRoleHolders } from './roles.ts'
import { db, participants } from './store.ts'
import type { Thread } from './store.ts'

/**
 * A Space's Box: its standing view of every task and the actions people take
 * on them. Each task in a Space is one thread with a number, a stage, an
 * assignee, a due date, and fields; every change is an event in its trail.
 *
 * What the Box shows and which stages and actions exist is a definition the
 * Space's agent may draft and a manager publishes. What no definition can
 * change is enforced here: only people move a task between stages, each
 * action checks who may make it, concurrent edits are refused by version,
 * and a Space set to `own` shows members only the tasks they are part of.
 */

export const DRAFT = 'draft'
const ID = /^[a-z][a-z0-9_]{0,23}$/
const DAY = 24 * 60 * 60 * 1000

export type Principal = 'requester' | 'assignee' | 'manager' | `role:${string}`
export type FieldType = 'text' | 'number' | 'date'
export type Condition = { field: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number }
export type BoxAction = {
  id: string
  label: string
  from: string[]
  to: string
  by: Principal[]
  /** The person must write a note, such as the receipt or the reason. */
  note?: boolean
  /** Only offered when the task's number field meets it, such as an amount over a limit. */
  if?: Condition
}
export type BoxView = {
  id: string
  title: string
  /**
   * overview: counts and a per-stage chart; calendar: tasks by due date;
   * stats: a number field summed, or tasks counted, by stage, month, or
   * assignee; files: the Space folder's recent versions and changes.
   */
  type: 'overview' | 'list' | 'board' | 'due' | 'calendar' | 'stats' | 'files'
  stages?: string[]
  mine?: 'assigned' | 'requested'
  /** For a due view: tasks due within this many days, and overdue ones. */
  days?: number
  /** For a stats view: the number field to sum; omit to count tasks. */
  field?: string
  /** For a stats view: how to group. */
  by?: 'stage' | 'month' | 'assignee'
}
export type BoxDefinition = {
  title: string
  /** `own`: members see only tasks they requested, are assigned, or wrote in. Managers see all. */
  privacy: 'space' | 'own'
  stages: { id: string; label: string; final?: boolean }[]
  fields: { id: string; label: string; type: FieldType }[]
  roles: { id: string; label: string }[]
  actions: BoxAction[]
  views: BoxView[]
  /** Days before the due date to remind the assignee; overdue tasks also remind managers. */
  remind_days: number[]
  /** Deadlines read from files uploaded to the Space become draft tasks, as for contracts and permits. */
  draft_from_files?: boolean
}

const VIEW_TYPES: BoxView['type'][] = ['overview', 'list', 'board', 'due', 'calendar', 'stats', 'files']

export const DEFAULT_BOX: BoxDefinition = {
  title: 'Box',
  privacy: 'space',
  stages: [
    { id: 'open', label: 'In progress' },
    { id: 'waiting', label: 'Waiting' },
    { id: 'done', label: 'Done', final: true },
    { id: 'cancelled', label: 'Cancelled', final: true },
  ],
  fields: [],
  roles: [],
  actions: [
    { id: 'wait', label: 'Waiting on someone', from: ['open'], to: 'waiting', by: ['assignee', 'manager'] },
    { id: 'resume', label: 'Resume', from: ['waiting'], to: 'open', by: ['assignee', 'manager'] },
    { id: 'complete', label: 'Mark done', from: ['open', 'waiting'], to: 'done', by: ['assignee', 'manager'] },
    { id: 'cancel', label: 'Cancel', from: ['open', 'waiting'], to: 'cancelled', by: ['requester', 'manager'], note: true },
    { id: 'reopen', label: 'Reopen', from: ['done', 'cancelled'], to: 'open', by: ['manager'] },
  ],
  views: [
    { id: 'overview', title: 'Overview', type: 'overview' },
    { id: 'mine', title: 'My tasks', type: 'list', mine: 'assigned', stages: ['open', 'waiting'] },
    { id: 'due', title: 'Due soon', type: 'due', days: 14 },
    { id: 'board', title: 'Board', type: 'board' },
    { id: 'calendar', title: 'Calendar', type: 'calendar' },
    { id: 'files', title: 'Files', type: 'files' },
  ],
  remind_days: [3, 0],
  draft_from_files: true,
}

export class BoxProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

export type Task = {
  thread_id: string
  space_id: string
  number: number
  title: string
  stage: string
  requester_id: number
  requester_name: string
  assignee_id: number | null
  assignee_name: string | null
  due_at: number | null
  fields: Record<string, string | number>
  suggestion: Suggestion | null
  version: number
  created_at: number
  updated_at: number
}

/** What the agent proposed for a task; a person accepts or dismisses it. */
export type Suggestion = {
  action?: string
  due_date?: string
  assignee?: { id: number; name: string }
  fields?: Record<string, string | number>
  reason: string
  at: number
}

export type TaskEvent = {
  id: number
  thread_id: string
  actor_name: string
  via: 'user' | 'agent' | 'system'
  action: string
  detail: string
  created_at: number
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      thread_id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      workspace_id INTEGER NOT NULL,
      number INTEGER NOT NULL,
      stage TEXT NOT NULL,
      requester_id INTEGER NOT NULL,
      requester_name TEXT NOT NULL,
      assignee_id INTEGER,
      assignee_name TEXT,
      due_at INTEGER,
      fields TEXT NOT NULL DEFAULT '{}',
      suggestion TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      reminded INTEGER,
      agent_seen INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (workspace_id, number)
    );
    CREATE INDEX IF NOT EXISTS tasks_space ON tasks (space_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks (due_at);
    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      space_id TEXT NOT NULL,
      actor_id INTEGER NOT NULL,
      actor_name TEXT NOT NULL,
      via TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_events_thread ON task_events (thread_id, id);
    CREATE TABLE IF NOT EXISTS box_versions (
      space_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      definition TEXT NOT NULL,
      state TEXT NOT NULL,
      author_name TEXT NOT NULL,
      via TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_by TEXT,
      PRIMARY KEY (space_id, version)
    );
    CREATE TABLE IF NOT EXISTS knowledge_drafts (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS box_roles (
      space_id TEXT NOT NULL,
      role TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (space_id, role, user_id)
    );
  `)
  ready = true
  return database
}

// ---------------------------------------------------------------------------
// Definitions

function label(value: unknown, what: string, max = 60): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || Array.from(text).length > max) throw new BoxProblem(`${what} must be 1 to ${max} characters`)
  return text
}

function ids<T>(list: unknown, what: string, max: number, read: (item: Record<string, unknown>) => T & { id: string }): T[] {
  if (list === undefined) return []
  if (!Array.isArray(list) || list.length > max) throw new BoxProblem(`${what} must be a list of at most ${max}`)
  const seen = new Set<string>()
  return list.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new BoxProblem(`each of ${what} must be an object`)
    const item = read(raw as Record<string, unknown>)
    if (!ID.test(item.id) || item.id === DRAFT) throw new BoxProblem(`${what} id "${item.id}" must be lowercase letters, digits, and _`)
    if (seen.has(item.id)) throw new BoxProblem(`${what} id "${item.id}" is used twice`)
    seen.add(item.id)
    return item
  })
}

/** Checks a definition the agent or a person wrote, and returns it in canonical form. */
export function validateBox(input: unknown): BoxDefinition {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BoxProblem('the definition must be an object')
  const raw = input as Record<string, unknown>
  const stages = ids(raw.stages, 'stages', 12, (item) => ({
    id: String(item.id ?? ''),
    label: label(item.label, 'a stage label'),
    ...(item.final === true ? { final: true } : {}),
  }))
  if (stages.length < 2) throw new BoxProblem('a Box needs at least two stages')
  if (stages[0]?.final) throw new BoxProblem('the first stage is where new tasks start; it cannot be final')
  if (!stages.some((stage) => stage.final)) throw new BoxProblem('at least one stage must be final')
  const stageIds = new Set(stages.map((stage) => stage.id))
  const fields = ids(raw.fields, 'fields', 12, (item) => {
    const type = item.type
    if (type !== 'text' && type !== 'number' && type !== 'date') throw new BoxProblem('a field type is text, number, or date')
    return { id: String(item.id ?? ''), label: label(item.label, 'a field label'), type: type as FieldType }
  })
  const roles = ids(raw.roles, 'roles', 8, (item) => ({ id: String(item.id ?? ''), label: label(item.label, 'a role label') }))
  const principals = new Set<string>(['requester', 'assignee', 'manager', ...roles.map((role) => `role:${role.id}`)])
  const actions = ids(raw.actions, 'actions', 24, (item) => {
    const from = Array.isArray(item.from) ? item.from.map(String) : []
    const by = Array.isArray(item.by) ? item.by.map(String) : []
    const to = String(item.to ?? '')
    if (from.length === 0 || from.some((stage) => !stageIds.has(stage))) throw new BoxProblem(`action ${String(item.id)}: from must list known stages`)
    if (!stageIds.has(to)) throw new BoxProblem(`action ${String(item.id)}: to must be a known stage`)
    if (by.length === 0 || by.some((who) => !principals.has(who))) {
      throw new BoxProblem(`action ${String(item.id)}: by takes requester, assignee, manager, or role:<a declared role>`)
    }
    const action: BoxAction = { id: String(item.id ?? ''), label: label(item.label, 'an action label'), from, to, by: by as Principal[] }
    if (item.note === true) action.note = true
    if (item.if !== undefined) {
      const condition = item.if as Record<string, unknown>
      const field = fields.find((candidate) => candidate.id === condition?.field)
      if (!field || field.type !== 'number') throw new BoxProblem(`action ${action.id}: if needs a number field`)
      if (!['gt', 'gte', 'lt', 'lte'].includes(String(condition.op))) throw new BoxProblem(`action ${action.id}: if.op is gt, gte, lt, or lte`)
      if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) throw new BoxProblem(`action ${action.id}: if.value must be a number`)
      action.if = { field: field.id, op: condition.op as Condition['op'], value: condition.value }
    }
    return action
  })
  const views = ids(raw.views, 'views', 8, (item) => {
    const type = item.type
    if (typeof type !== 'string' || !VIEW_TYPES.includes(type as BoxView['type'])) {
      throw new BoxProblem(`a view type is ${VIEW_TYPES.join(', ')}`)
    }
    const view: BoxView = { id: String(item.id ?? ''), title: label(item.title, 'a view title'), type: type as BoxView['type'] }
    if (item.stages !== undefined) {
      if (!Array.isArray(item.stages) || item.stages.some((stage) => !stageIds.has(String(stage)))) {
        throw new BoxProblem(`view ${view.id}: stages must be known stages`)
      }
      view.stages = item.stages.map(String)
    }
    if (item.mine === 'assigned' || item.mine === 'requested') view.mine = item.mine
    if (type === 'due') view.days = Math.min(365, Math.max(1, Number(item.days) || 14))
    if (type === 'stats') {
      if (item.field !== undefined) {
        const field = fields.find((candidate) => candidate.id === item.field)
        if (!field || field.type !== 'number') throw new BoxProblem(`view ${view.id}: field must be a number field`)
        view.field = field.id
      }
      view.by = item.by === 'month' || item.by === 'assignee' ? item.by : 'stage'
    }
    return view
  })
  if (views.length === 0) throw new BoxProblem('a Box needs at least one view')
  const remind = Array.isArray(raw.remind_days) ? raw.remind_days : []
  if (remind.length > 5 || remind.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 90)) {
    throw new BoxProblem('remind_days holds up to 5 whole days from 0 to 90')
  }
  return {
    title: label(raw.title ?? 'Box', 'the title', 80),
    privacy: raw.privacy === 'own' ? 'own' : 'space',
    stages,
    fields,
    roles,
    actions,
    views,
    remind_days: [...new Set(remind as number[])].sort((a, b) => b - a),
    ...(raw.draft_from_files === true ? { draft_from_files: true } : {}),
  }
}

export type BoxVersion = {
  version: number
  definition: BoxDefinition
  state: 'draft' | 'published' | 'discarded'
  author_name: string
  via: 'user' | 'agent'
  note: string
  created_at: number
  decided_by: string | null
}

function versionRow(row: Record<string, unknown> | undefined): BoxVersion | undefined {
  if (!row) return undefined
  return { ...(row as unknown as BoxVersion), definition: JSON.parse(String(row.definition)) as BoxDefinition }
}

/** The definition in force before `version` was published. */
function previousDefinition(spaceId: string, version: number): BoxDefinition {
  const row = versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'published' AND version < ? ORDER BY version DESC LIMIT 1`)
      .get(spaceId, version) as Record<string, unknown> | undefined
  )
  return row?.definition ?? DEFAULT_BOX
}

/** The definition in force: the newest published one, or the default. */
export function boxOf(spaceId: string): { version: number; definition: BoxDefinition } {
  const row = versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'published' ORDER BY version DESC LIMIT 1`)
      .get(spaceId) as Record<string, unknown> | undefined
  )
  return row ? { version: row.version, definition: row.definition } : { version: 0, definition: DEFAULT_BOX }
}

export function boxDraft(spaceId: string): BoxVersion | undefined {
  return versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'draft' ORDER BY version DESC LIMIT 1`)
      .get(spaceId) as Record<string, unknown> | undefined
  )
}

/** Stores a definition as a draft. Only a manager's publish puts it in force. */
export function draftBox(spaceId: string, input: unknown, author: { name: string; via: 'user' | 'agent' }, note = ''): BoxVersion {
  const definition = validateBox(input)
  const database = store()
  const { next } = database
    .prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM box_versions WHERE space_id = ?')
    .get(spaceId) as { next: number }
  database.prepare(`UPDATE box_versions SET state = 'discarded' WHERE space_id = ? AND state = 'draft'`).run(spaceId)
  database
    .prepare('INSERT INTO box_versions (space_id, version, definition, state, author_name, via, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(spaceId, next, JSON.stringify(definition), 'draft', author.name, author.via, note.slice(0, 2000), Date.now())
  return boxDraft(spaceId)!
}

export function decideBox(user: GatewayUser, space: Space, version: number, publish: boolean): BoxVersion {
  if (spaceRole(user, space) !== 'manager') throw new BoxProblem('only the space’s managers publish its Box', 403)
  const draft = boxDraft(space.id)
  if (!draft || draft.version !== version) throw new BoxProblem('this draft is no longer pending', 409)
  store()
    .prepare('UPDATE box_versions SET state = ?, decided_by = ? WHERE space_id = ? AND version = ?')
    .run(publish ? 'published' : 'discarded', user.username, space.id, version)
  if (publish) {
    // Tasks in a stage the new Box drops move to its first stage, or its first final one if they were finished,
    // so renaming or merging stages never strands work. Deleted tasks are left alone.
    const before = previousDefinition(space.id, version)
    const next = draft.definition
    const kept = new Set(next.stages.map((stage) => stage.id))
    const open = next.stages[0]!
    const closed = next.stages.find((stage) => stage.final) ?? open
    const stranded = store()
      .prepare(
        `SELECT t.thread_id FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.space_id = ? AND t.stage != ? AND th.deleted = 0`
      )
      .all(space.id, DRAFT) as { thread_id: string }[]
    for (const { thread_id } of stranded) {
      const task = findTask(thread_id)!
      if (kept.has(task.stage)) continue
      const old = before.stages.find((stage) => stage.id === task.stage)
      const target = old?.final ? closed : open
      const moved = bump(task, { stage: target.id })
      record(moved, { id: user.id, name: user.username, via: 'user' }, 'restage', `${old?.label ?? task.stage} → ${target.label}`)
    }
  }
  return versionRow(
    store().prepare('SELECT * FROM box_versions WHERE space_id = ? AND version = ?').get(space.id, version) as Record<string, unknown>
  )!
}

export function boxHistory(spaceId: string): BoxVersion[] {
  return (
    store().prepare('SELECT * FROM box_versions WHERE space_id = ? ORDER BY version DESC LIMIT 20').all(spaceId) as Record<string, unknown>[]
  ).map((row) => versionRow(row)!)
}

// ---------------------------------------------------------------------------
// Roles

export function boxRoles(spaceId: string): { role: string; user_id: number }[] {
  return store().prepare('SELECT role, user_id FROM box_roles WHERE space_id = ?').all(spaceId) as { role: string; user_id: number }[]
}

/** The roles one person plays in a Space: the team roles they hold, and the ones its managers gave them there. */
export function rolesIn(space: { id: string; workspace_id: number }, userId: number): string[] {
  const own = boxRoles(space.id).filter((row) => row.user_id === userId).map((row) => row.role)
  return [...new Set([...memberTeamRoles(space.workspace_id, userId), ...own])]
}

export function setBoxRoles(spaceId: string, userId: number, roles: string[]): void {
  const database = store()
  database.prepare('DELETE FROM box_roles WHERE space_id = ? AND user_id = ?').run(spaceId, userId)
  const insert = database.prepare('INSERT INTO box_roles (space_id, role, user_id) VALUES (?, ?, ?)')
  for (const role of new Set(roles)) if (ID.test(role)) insert.run(spaceId, role, userId)
}

// ---------------------------------------------------------------------------
// Tasks

const COLUMNS = `t.thread_id, t.space_id, t.number, th.title, t.stage, t.requester_id, t.requester_name, t.assignee_id,
  t.assignee_name, t.due_at, t.fields, t.suggestion, t.version, t.created_at, t.updated_at`

function toTask(row: Record<string, unknown>): Task {
  return {
    ...(row as unknown as Task),
    fields: JSON.parse(String(row.fields || '{}')) as Task['fields'],
    suggestion: row.suggestion ? (JSON.parse(String(row.suggestion)) as Suggestion) : null,
  }
}

export function findTask(threadId: string): Task | undefined {
  const row = store()
    .prepare(`SELECT ${COLUMNS} FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.thread_id = ? AND th.deleted = 0`)
    .get(threadId) as Record<string, unknown> | undefined
  return row ? toTask(row) : undefined
}

function insertTask(thread: Thread, space: Space, stage: string, requester: { id: number; name: string }, due: number | null): Task {
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    const { next } = database
      .prepare('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM tasks WHERE workspace_id = ?')
      .get(space.workspace_id) as { next: number }
    const now = Date.now()
    database
      .prepare(
        `INSERT INTO tasks (thread_id, space_id, workspace_id, number, stage, requester_id, requester_name, due_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(thread.id, space.id, space.workspace_id, next, stage, requester.id, requester.name, due, now, now)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return findTask(thread.id)!
}

/** Records a Space thread as a task, in the Box's first stage. */
export function startTask(thread: Thread, space: Space, requester: { id: number; name: string }, due: string | null = null, note = ''): Task {
  const existing = findTask(thread.id)
  if (existing) return existing
  const task = insertTask(thread, space, boxOf(space.id).definition.stages[0]!.id, requester, parseDue(due))
  record(task, { id: requester.id, name: requester.name, via: 'user' }, 'create', note.slice(0, 1000))
  return task
}

/** Space threads made before tasks existed become tasks in their Box's first stage. */
export function backfillTasks(): void {
  const rows = store()
    .prepare(
      `SELECT th.id, th.user_id, th.space_id, s.workspace_id FROM threads th JOIN spaces s ON s.id = th.space_id
       WHERE th.space_id IS NOT NULL AND th.deleted = 0 AND th.id NOT IN (SELECT thread_id FROM tasks) ORDER BY th.created_at`
    )
    .all() as { id: string; user_id: number; space_id: string; workspace_id: number }[]
  for (const row of rows) {
    const name = participants(row.id).find((person) => person.user_id === row.user_id)?.username ?? String(row.user_id)
    insertTask(
      { id: row.id } as Thread,
      { id: row.space_id, workspace_id: row.workspace_id } as Space,
      boxOf(row.space_id).definition.stages[0]!.id,
      { id: row.user_id, name },
      null
    )
  }
}

type Actor = { id: number; name: string; via: 'user' | 'agent' | 'system' }

function record(task: Task, actor: Actor, action: string, detail: string): void {
  store()
    .prepare('INSERT INTO task_events (thread_id, space_id, actor_id, actor_name, via, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(task.thread_id, task.space_id, actor.id, actor.name, actor.via, action, detail.slice(0, 4000), Date.now())
}

export function taskEvents(threadId: string, limit = 100): TaskEvent[] {
  return (
    store()
      .prepare('SELECT id, thread_id, actor_name, via, action, detail, created_at FROM task_events WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
      .all(threadId, limit) as TaskEvent[]
  ).reverse()
}

/** Events people made since the agent last read the task, for its next run. */
export function unseenEvents(threadId: string): TaskEvent[] {
  const task = store().prepare('SELECT agent_seen FROM tasks WHERE thread_id = ?').get(threadId) as { agent_seen: number } | undefined
  if (!task) return []
  const rows = store()
    .prepare(`SELECT id, thread_id, actor_name, via, action, detail, created_at FROM task_events WHERE thread_id = ? AND id > ? AND via != 'agent' ORDER BY id`)
    .all(threadId, task.agent_seen) as TaskEvent[]
  const last = store().prepare('SELECT MAX(id) AS id FROM task_events WHERE thread_id = ?').get(threadId) as { id: number | null }
  store().prepare('UPDATE tasks SET agent_seen = ? WHERE thread_id = ?').run(last.id ?? 0, threadId)
  return rows
}

const isFinal = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

/** Everyone a task's change concerns: requester, assignee, and whoever wrote in it. */
export function taskAudience(task: Task): number[] {
  return [
    ...new Set([task.requester_id, ...(task.assignee_id ? [task.assignee_id] : []), ...participants(task.thread_id).map((person) => person.user_id)]),
  ]
}

/** Whether `user` may see `task`: anyone in the Space, unless the Box is `own`. */
export function canSeeTask(user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition): boolean {
  if (!canSee(user, space)) return false
  if (definition.privacy === 'space' || spaceRole(user, space) === 'manager') return true
  return task.requester_id === user.id || task.assignee_id === user.id || participants(task.thread_id).some((person) => person.user_id === user.id)
}

/** The parts `user` plays on `task`, which actions name in `by`. */
function principals(user: GatewayUser, space: Space, task: Task): Set<string> {
  const result = new Set<string>()
  const role = spaceRole(user, space)
  if (!role || role === 'viewer') return result
  if (task.requester_id === user.id) result.add('requester')
  if (task.assignee_id === user.id) result.add('assignee')
  if (role === 'manager') result.add('manager')
  for (const id of rolesIn(space, user.id)) result.add(`role:${id}`)
  return result
}

function meets(task: Task, condition: Condition | undefined): boolean {
  if (!condition) return true
  const value = Number(task.fields[condition.field])
  if (!Number.isFinite(value)) return false
  if (condition.op === 'gt') return value > condition.value
  if (condition.op === 'gte') return value >= condition.value
  if (condition.op === 'lt') return value < condition.value
  return value <= condition.value
}

/** The actions `user` may take on `task` now, for the buttons the Box shows. */
export function allowedActions(user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition): BoxAction[] {
  if (task.stage === DRAFT) return []
  const mine = principals(user, space, task)
  // Nobody approves or pays their own request: as its requester, an action is yours
  // only when it names the requester or you are the task's assignee.
  if (task.requester_id === user.id) for (const who of [...mine]) if (who === 'manager' || who.startsWith('role:')) mine.delete(who)
  // A role whose only holder is the requester would leave the request with nobody to approve it:
  // then the Space's managers stand in for that role.
  if (task.requester_id !== user.id && mine.has('manager')) {
    const holders = [...boxRoles(space.id), ...teamRoleHolders(space.workspace_id)]
    for (const action of definition.actions) {
      for (const who of action.by) {
        if (!who.startsWith('role:')) continue
        const role = who.slice(5)
        if (!holders.some((row) => row.role === role && row.user_id !== task.requester_id)) mine.add(who)
      }
    }
  }
  return definition.actions.filter(
    (action) => action.from.includes(task.stage) && action.by.some((who) => mine.has(who)) && meets(task, action.if)
  )
}

/**
 * Whether `user` may edit the task's due date and fields. The requester edits
 * only while the task is in its first stage, so an approved amount cannot
 * change behind its approver; nobody edits a finished task.
 */
export function canEditTask(user: GatewayUser, space: Space, task: Task): boolean {
  const definition = boxOf(space.id).definition
  if (isFinal(definition, task.stage)) return false
  const mine = principals(user, space, task)
  if (mine.has('manager') || mine.has('assignee')) return true
  return mine.has('requester') && (task.stage === DRAFT || task.stage === definition.stages[0]!.id)
}

/**
 * A task's fields change until it is approved: while it is a draft, in the first stage, or in any
 * stage from which an approval that reads the fields (an action with a condition, such as an
 * amount limit) still lies ahead. Comparing quotes can change the supplier and amount; an approved
 * amount cannot.
 */
export function fieldsOpen(definition: BoxDefinition, task: Task): boolean {
  if (task.stage === DRAFT || task.stage === definition.stages[0]!.id) return true
  const ahead = new Set(definition.actions.filter((action) => action.if).flatMap((action) => action.from))
  for (let grew = true; grew; ) {
    grew = false
    for (const action of definition.actions) {
      if (!ahead.has(action.to)) continue
      for (const stage of action.from) if (!ahead.has(stage)) ahead.add(stage), (grew = true)
    }
  }
  return ahead.has(task.stage)
}

function checkVersion(task: Task, version: unknown): void {
  if (version !== task.version) throw new BoxProblem('the task changed since you opened it; reload it', 409)
}

function bump(task: Task, changes: Record<string, unknown>): Task {
  const keys = Object.keys(changes)
  const result = store()
    .prepare(`UPDATE tasks SET ${keys.map((key) => `${key} = ?`).join(', ')}, version = version + 1, updated_at = ? WHERE thread_id = ? AND version = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), Date.now(), task.thread_id, task.version)
  if (result.changes !== 1) throw new BoxProblem('the task changed since you opened it; reload it', 409)
  store().prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(Date.now(), task.thread_id)
  return findTask(task.thread_id)!
}

/** A person moves a task through one of the Box's actions. */
export function act(user: GatewayUser, space: Space, task: Task, actionId: string, version: unknown, note: unknown): Task {
  checkVersion(task, version)
  const definition = boxOf(space.id).definition
  const action = definition.actions.find((item) => item.id === actionId)
  if (!action) throw new BoxProblem('unknown action')
  if (!allowedActions(user, space, task, definition).some((item) => item.id === actionId)) {
    throw new BoxProblem('you cannot take this action on this task now', 403)
  }
  const text = typeof note === 'string' ? note.trim().slice(0, 4000) : ''
  if (action.note && !text) throw new BoxProblem('this action needs a note')
  const next = bump(task, { stage: action.to, suggestion: null, reminded: null })
  const named = (stage: string) => definition.stages.find((item) => item.id === stage)?.label ?? stage
  record(next, { id: user.id, name: user.username, via: 'user' }, action.id, [`${named(task.stage)} → ${named(action.to)}`, text].filter(Boolean).join(' · '))
  return next
}

export type TaskChange = { assignee?: { id: number; name: string } | null; due_date?: string | null; fields?: Record<string, unknown>; title?: string }

/** A due date as YYYY-MM-DD, kept as the end of that day in Vietnam time. */
export function parseDue(value: unknown): number | null {
  if (value === null || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BoxProblem('a due date is YYYY-MM-DD')
  const year = Number(value.slice(0, 4))
  // A year typed digit by digit (0002, 0020) is never a real date.
  if (year < 2000 || year > 2100) throw new BoxProblem('a date must be between 2000 and 2100')
  const time = Date.parse(`${value}T23:59:59+07:00`)
  if (Number.isNaN(time)) throw new BoxProblem('a due date is YYYY-MM-DD')
  return time
}

export function dueDate(time: number | null): string | null {
  return time === null ? null : new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/**
 * A number as people type it. Amounts decide approvals, so "4.028.400" and
 * "4,028,400" are four million (thousands separators, as in Vietnamese and
 * English), "1,5" and "1.5" are one and a half, and anything unclear is
 * refused rather than guessed. Currency marks and spaces are ignored.
 */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  let text = raw.replace(/[\s\u00a0]|₫|đ|vnd|usd|\$/gi, '')
  if (!/^-?[\d.,]+$/.test(text) || !/\d/.test(text)) return null
  if (/^-?\d{1,3}(\.\d{3})+$/.test(text) || /^-?\d{1,3}(,\d{3})+$/.test(text)) {
    text = text.replace(/[.,]/g, '')
  } else if (text.includes('.') && text.includes(',')) {
    const decimal = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ','
    const grouping = decimal === '.' ? ',' : '.'
    const [whole, fraction, ...rest] = text.split(decimal)
    if (rest.length > 0 || !/^-?\d{1,3}([.,]\d{3})*$/.test(whole!) || whole!.includes(decimal)) return null
    text = `${whole!.split(grouping).join('')}.${fraction}`
  } else {
    const separators = text.match(/[.,]/g) ?? []
    if (separators.length > 1) return null
    text = text.replace(',', '.')
  }
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

function readFields(definition: BoxDefinition, input: Record<string, unknown>, current: Task['fields']): Task['fields'] {
  const result = { ...current }
  for (const [key, raw] of Object.entries(input)) {
    const field = definition.fields.find((item) => item.id === key)
    if (!field) throw new BoxProblem(`unknown field ${key}`)
    if (raw === null || raw === '') {
      delete result[key]
    } else if (field.type === 'number') {
      const number = parseAmount(raw)
      if (number === null) throw new BoxProblem('Enter a number, such as 4.028.400')
      result[key] = number
    } else if (field.type === 'date') {
      parseDue(raw)
      result[key] = String(raw)
    } else {
      result[key] = String(raw).slice(0, 500)
    }
  }
  return result
}

/** A person edits a task's assignee, due date, or fields. Only managers assign others; anyone may take an unassigned task. */
export function editTask(user: GatewayUser, space: Space, task: Task, change: TaskChange, version: unknown): Task {
  checkVersion(task, version)
  const role = spaceRole(user, space)
  if (!role || role === 'viewer') throw new BoxProblem('you can only view this space', 403)
  const changes: Record<string, unknown> = {}
  const said: string[] = []
  if (change.assignee !== undefined) {
    const claiming = change.assignee?.id === user.id && task.assignee_id === null
    if (role !== 'manager' && !claiming) throw new BoxProblem('only the space’s managers assign tasks', 403)
    changes.assignee_id = change.assignee?.id ?? null
    changes.assignee_name = change.assignee?.name ?? null
    said.push(`assignee: ${change.assignee?.name ?? '—'}`)
  }
  if (!canEditTask(user, space, task) && (change.due_date !== undefined || change.fields !== undefined || change.title !== undefined)) {
    throw new BoxProblem('only the requester, the assignee, or a manager edits this task', 403)
  }
  if (change.due_date !== undefined) {
    changes.due_at = parseDue(change.due_date)
    changes.reminded = null
    said.push(`due: ${change.due_date ?? '—'}`)
  }
  if (change.fields !== undefined) {
    // What was approved stays what is paid: after the first stage nobody changes a task's details.
    if (!fieldsOpen(boxOf(space.id).definition, task)) throw new BoxProblem('details are locked once a task moves on; reject it and submit again to change them', 409)
    changes.fields = JSON.stringify(readFields(boxOf(space.id).definition, change.fields, task.fields))
    said.push(Object.entries(change.fields).map(([key, value]) => `${key}: ${String(value ?? '—')}`).join(', '))
  }
  if (change.title !== undefined) {
    const title = change.title.trim().slice(0, 200)
    if (!title) throw new BoxProblem('the title is empty')
    store().prepare('UPDATE threads SET title = ? WHERE id = ?').run(title, task.thread_id)
    said.push(`title: ${title}`)
  }
  if (Object.keys(changes).length === 0 && change.title === undefined) throw new BoxProblem('nothing to change')
  const next = Object.keys(changes).length > 0 ? bump(task, changes) : findTask(task.thread_id)!
  record(next, { id: user.id, name: user.username, via: 'user' }, 'edit', said.join(' · '))
  return next
}

// ---------------------------------------------------------------------------
// The agent's side: suggestions and drafts only

/**
 * The agent proposes a change to a task. Nothing changes until a person
 * accepts it, and accepting runs with that person's permissions.
 */
export function suggest(task: Task, agentFor: { id: number; name: string }, input: Omit<Suggestion, 'at'>): Task {
  const definition = boxOf(task.space_id).definition
  if (input.action && !definition.actions.some((action) => action.id === input.action)) throw new BoxProblem(`unknown action ${input.action}`)
  if (input.due_date !== undefined) parseDue(input.due_date)
  if (input.fields) readFields(definition, input.fields, {})
  const reason = input.reason.trim().slice(0, 1000)
  if (!reason) throw new BoxProblem('give the reason for the suggestion')
  const suggestion: Suggestion = { ...input, reason, at: Date.now() }
  store().prepare('UPDATE tasks SET suggestion = ?, updated_at = ? WHERE thread_id = ?').run(JSON.stringify(suggestion), Date.now(), task.thread_id)
  const next = findTask(task.thread_id)!
  record(next, { ...agentFor, via: 'agent' }, 'suggest', reason)
  return next
}

/**
 * A person accepts the agent's suggestion: each part applies only if they could make it themselves.
 * A requester may fill in their own request but not move it on, so when the action is not theirs
 * the changes apply and the action stays suggested for someone who may take it.
 */
export function acceptSuggestion(user: GatewayUser, space: Space, task: Task, version: unknown, note: unknown): Task {
  checkVersion(task, version)
  const suggestion = task.suggestion
  if (!suggestion) throw new BoxProblem('there is no suggestion to accept', 409)
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    let current = task
    const change: TaskChange = {}
    if (suggestion.due_date !== undefined) change.due_date = suggestion.due_date
    if (suggestion.fields) change.fields = suggestion.fields
    if (suggestion.assignee) change.assignee = suggestion.assignee
    const changed = Object.keys(change).length > 0
    if (changed) current = editTask(user, space, current, change, current.version)
    const action = suggestion.action
    if (action && changed && !allowedActions(user, space, current).some((item) => item.id === action)) {
      current = bump(current, { suggestion: JSON.stringify({ action, reason: suggestion.reason, at: suggestion.at }) })
    } else {
      if (action) current = act(user, space, current, action, current.version, note || suggestion.reason)
      current = bump(current, { suggestion: null })
    }
    database.exec('COMMIT')
    return current
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function dismissSuggestion(user: GatewayUser, space: Space, task: Task, version: unknown): Task {
  checkVersion(task, version)
  if (!canEditTask(user, space, task)) throw new BoxProblem('only the requester, the assignee, or a manager can dismiss it', 403)
  const next = bump(task, { suggestion: null })
  record(next, { id: user.id, name: user.username, via: 'user' }, 'dismiss', '')
  return next
}

/** The agent drafts a new task, such as a contract's expiry it found in a file; its requester confirms it. */
export function draftTask(thread: Thread, space: Space, requester: { id: number; name: string }, due: string | null, reason: string): Task {
  const task = insertTask(thread, space, DRAFT, requester, parseDue(due))
  record(task, { ...requester, via: 'agent' }, 'draft', reason.slice(0, 1000))
  return task
}

export function confirmDraft(user: GatewayUser, space: Space, task: Task, keep: boolean): Task {
  if (task.stage !== DRAFT) throw new BoxProblem('this task is not a draft', 409)
  const role = spaceRole(user, space)
  if (task.requester_id !== user.id && role !== 'manager') throw new BoxProblem('only its requester or a manager confirms a drafted task', 403)
  if (!keep) {
    store().prepare('UPDATE threads SET deleted = 1 WHERE id = ?').run(task.thread_id)
    record(task, { id: user.id, name: user.username, via: 'user' }, 'discard', '')
    return task
  }
  const next = bump(task, { stage: boxOf(space.id).definition.stages[0]!.id })
  record(next, { id: user.id, name: user.username, via: 'user' }, 'confirm', '')
  return next
}

export function spaceTasks(spaceId: string, limit = 500): Task[] {
  return (
    store()
      .prepare(`SELECT ${COLUMNS} FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.space_id = ? AND th.deleted = 0 ORDER BY t.updated_at DESC LIMIT ?`)
      .all(spaceId, limit) as Record<string, unknown>[]
  ).map(toTask)
}

// ---------------------------------------------------------------------------
// Reminders

export type Reminder = { userIds: number[]; task: Task; daysLeft: number }

/**
 * Due tasks remind their assignee (or requester) at each of the Box's
 * remind_days before the due date, once each; an overdue task also reminds
 * the Space's managers, once. Returns what to send so the caller pushes.
 */
export function dueReminders(now: number, managersOf: (spaceId: string) => number[]): Reminder[] {
  const rows = store()
    .prepare(`SELECT ${COLUMNS}, t.reminded FROM tasks t JOIN threads th ON th.id = t.thread_id
      WHERE th.deleted = 0 AND t.due_at IS NOT NULL AND t.stage != ? AND t.due_at < ?`)
    .all(DRAFT, now + 91 * DAY) as (Record<string, unknown> & { reminded: number | null })[]
  const result: Reminder[] = []
  for (const row of rows) {
    const task = toTask(row)
    const definition = boxOf(task.space_id).definition
    if (isFinal(definition, task.stage)) continue
    const daysLeft = Math.max(0, Math.floor((task.due_at! - now) / DAY))
    // -1 marks the overdue reminder, which is sent after every earlier one.
    const level = task.due_at! < now ? -1 : definition.remind_days.filter((day) => daysLeft <= day).at(-1)
    if (level === undefined) continue
    if (row.reminded !== null && row.reminded <= level) continue
    store().prepare('UPDATE tasks SET reminded = ? WHERE thread_id = ?').run(level, task.thread_id)
    const owner = task.assignee_id ?? task.requester_id
    const userIds = level === -1 ? [...new Set([owner, ...managersOf(task.space_id)])] : [owner]
    record(task, { id: 0, name: 'Ebox', via: 'system' }, level === -1 ? 'overdue' : 'reminder', dueDate(task.due_at) ?? '')
    result.push({ userIds, task, daysLeft })
  }
  return result
}

// ---------------------------------------------------------------------------
// Knowledge: how a finished matter was handled, approved into the Space folder

export type KnowledgeDraft = { id: string; thread_id: string; name: string; content: string; reason: string; author_name: string; created_at: number }

export function proposeKnowledge(spaceId: string, threadId: string, author: string, name: string, content: string, reason: string): KnowledgeDraft {
  const file = name.trim().replace(/[\\/]/g, '-').slice(0, 100)
  if (!file) throw new BoxProblem('name is empty')
  const body = content.trim()
  if (!body || body.length > 20_000) throw new BoxProblem('content must be 1 to 20000 characters')
  const pending = store().prepare(`SELECT COUNT(*) AS n FROM knowledge_drafts WHERE space_id = ? AND state = 'pending'`).get(spaceId) as { n: number }
  if (pending.n >= 20) throw new BoxProblem('20 notes already wait for approval in this Space')
  const draft: KnowledgeDraft = {
    id: crypto.randomUUID(),
    thread_id: threadId,
    name: /\.(md|txt)$/i.test(file) ? file : `${file}.md`,
    content: body,
    reason: reason.trim().slice(0, 1000),
    author_name: author,
    created_at: Date.now(),
  }
  store()
    .prepare('INSERT INTO knowledge_drafts (id, space_id, thread_id, name, content, reason, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(draft.id, spaceId, threadId, draft.name, draft.content, draft.reason, author, draft.created_at)
  return draft
}

export function pendingKnowledge(spaceId: string): KnowledgeDraft[] {
  return store()
    .prepare(`SELECT id, thread_id, name, content, reason, author_name, created_at FROM knowledge_drafts WHERE space_id = ? AND state = 'pending' ORDER BY created_at`)
    .all(spaceId) as KnowledgeDraft[]
}

/**
 * A manager settles a pending note. An approved note is saved by `save` (as a
 * Space file) before it stops pending, so a failed save leaves it to retry.
 */
export async function decideKnowledge<T>(
  user: GatewayUser,
  space: Space,
  id: string,
  approve: boolean,
  save: (draft: KnowledgeDraft) => Promise<T>
): Promise<T | null> {
  if (spaceRole(user, space) !== 'manager') throw new BoxProblem('only the space’s managers approve knowledge', 403)
  const draft = pendingKnowledge(space.id).find((item) => item.id === id)
  if (!draft) throw new BoxProblem('this note is no longer pending', 409)
  const saved = approve ? await save(draft) : null
  store().prepare('UPDATE knowledge_drafts SET state = ? WHERE id = ?').run(approve ? 'approved' : 'discarded', id)
  return saved
}
