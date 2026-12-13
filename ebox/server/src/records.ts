import { boxOf, BoxProblem, draftTask, filled, findTask, readValue, valueText } from './box.ts'
import type { BoxField, FieldValue, RecordType, Task } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { canWrite, spaceRole } from './spaces.ts'
import type { Space } from './spaces.ts'
import { createThread, db } from './store.ts'
import { DEFAULT_MODEL } from './catalog.ts'

/**
 * Records are the long-lived things a Space's tasks are about: an employee,
 * a candidate, a supplier, a permit. Their kind (fields, identifying key,
 * tracked dates, private fields) is part of the Box definition.
 *
 * Every value keeps where it came from. People's edits take effect at once;
 * Ebox's readings of files are proposals a person confirms, and a proposal
 * that differs from the current value sits beside it until someone chooses.
 * Nothing decides on its own which document is right.
 */

export type RecordValue = {
  id: number
  field: string
  value: FieldValue
  source: string | null
  source_name: string
  state: 'confirmed' | 'proposed' | 'replaced' | 'rejected'
  by_name: string
  via: 'user' | 'agent'
  created_at: number
  decided_by: string | null
}

export type SpaceRecord = {
  id: string
  space_id: string
  number: number
  title: string
  values: Record<string, FieldValue>
  state: 'draft' | 'active' | 'archived'
  version: number
  created_by: number
  created_by_name: string
  created_at: number
  updated_at: number
}

const DAY = 24 * 60 * 60 * 1000

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      workspace_id INTEGER NOT NULL,
      number INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      "values" TEXT NOT NULL DEFAULT '{}',
      state TEXT NOT NULL DEFAULT 'active',
      version INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (space_id, number)
    );
    CREATE INDEX IF NOT EXISTS records_space ON records (space_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS record_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id TEXT NOT NULL,
      field TEXT NOT NULL,
      value TEXT NOT NULL,
      source TEXT,
      source_name TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL,
      by_name TEXT NOT NULL,
      via TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      decided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS record_values_record ON record_values (record_id, field, id);
    CREATE TABLE IF NOT EXISTS record_tracks (
      record_id TEXT NOT NULL,
      field TEXT NOT NULL,
      date TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      PRIMARY KEY (record_id, field, date)
    );
  `)
  ready = true
  return database
}

function kindOf(spaceId: string): RecordType {
  const kind = boxOf(spaceId).definition.records
  if (!kind) throw new BoxProblem('this Space’s Box keeps no records', 404)
  return kind
}

function toRecord(row: Record<string, unknown>): SpaceRecord {
  return { ...(row as unknown as SpaceRecord), values: JSON.parse(String(row.values || '{}')) as SpaceRecord['values'] }
}

const COLUMNS = `id, space_id, number, title, "values", state, version, created_by, created_by_name, created_at, updated_at`

/** Whether `user` sees a record's private fields, such as salary or ID numbers: the Space's managers do. */
export const seesPrivate = (user: GatewayUser, space: Space) => spaceRole(user, space) === 'manager'

/** A record as `user` may see it: private fields removed for everyone but managers. */
export function recordView(user: GatewayUser, space: Space, record: SpaceRecord) {
  const kind = kindOf(space.id)
  const hidden = seesPrivate(user, space) ? [] : (kind.private ?? [])
  const values = Object.fromEntries(Object.entries(record.values).filter(([key]) => !hidden.includes(key)))
  // Ebox's readings that wait for a person, so a draft card is not blank.
  const proposed = Object.fromEntries(Object.entries(proposedValues(record)).filter(([key]) => !hidden.includes(key)))
  return { ...record, values, hidden, proposed }
}

/** The latest reading waiting for a person in each field of `record`. */
export function proposedValues(record: SpaceRecord): Record<string, FieldValue> {
  const rows = store().prepare(`SELECT field, value FROM record_values WHERE record_id = ? AND state = 'proposed' ORDER BY id`).all(record.id) as { field: string; value: string }[]
  return Object.fromEntries(rows.map((row) => [row.field, JSON.parse(row.value) as FieldValue]))
}

/** Finds a record by its id or by the number people and the agent call it, such as "#12". */
export function findRecord(spaceId: string, id: string): SpaceRecord | undefined {
  const number = /^#?\d+$/.test(id.trim()) ? Number(id.trim().replace('#', '')) : null
  const row = (
    number === null
      ? store().prepare(`SELECT ${COLUMNS} FROM records WHERE id = ? AND space_id = ?`).get(id, spaceId)
      : store().prepare(`SELECT ${COLUMNS} FROM records WHERE number = ? AND space_id = ?`).get(number, spaceId)
  ) as Record<string, unknown> | undefined
  return row ? toRecord(row) : undefined
}

export function spaceRecords(spaceId: string, includeArchived = false): SpaceRecord[] {
  return (
    store()
      .prepare(`SELECT ${COLUMNS} FROM records WHERE space_id = ? ${includeArchived ? '' : `AND state != 'archived'`} ORDER BY updated_at DESC LIMIT 1000`)
      .all(spaceId) as Record<string, unknown>[]
  ).map(toRecord)
}

/** Each field's value history and open proposals, newest last. Private fields only for those who see them. */
export function recordValues(user: GatewayUser, space: Space, record: SpaceRecord): RecordValue[] {
  const hidden = seesPrivate(user, space) ? [] : (kindOf(space.id).private ?? [])
  return (store().prepare('SELECT * FROM record_values WHERE record_id = ? ORDER BY id').all(record.id) as Record<string, unknown>[])
    .map((row) => ({ ...(row as unknown as RecordValue), value: JSON.parse(String(row.value)) as FieldValue }))
    .filter((value) => !hidden.includes(value.field))
}

/** Tasks about a record, newest first. */
export function recordTasks(recordId: string): Task[] {
  const rows = store().prepare('SELECT thread_id FROM tasks WHERE record_id = ? ORDER BY created_at DESC LIMIT 100').all(recordId) as { thread_id: string }[]
  return rows.map((row) => findTask(row.thread_id)).filter((task): task is Task => task !== undefined)
}

function readValues(kind: RecordType, input: unknown, allowPrivate: boolean): Record<string, FieldValue> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BoxProblem('values is an object of field ids to values')
  const result: Record<string, FieldValue> = {}
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const field = kind.fields.find((item) => item.id === key)
    if (!field) throw new BoxProblem(`unknown record field ${key}`)
    if (!allowPrivate && kind.private?.includes(key)) throw new BoxProblem(`only the Space’s managers set ${field.label}`, 403)
    if (raw === null || raw === '') continue
    result[key] = readValue(field, raw)
  }
  return result
}

const normalized = (value: FieldValue | undefined) =>
  value === undefined ? '' : typeof value === 'string' ? value.replace(/[\s.\-()]/g, '').toLowerCase() : JSON.stringify(value)

export const phoneKey = (value: FieldValue | undefined) => normalized(value).replace(/^\+84(?=\d{9,10}$)/, '0')

/** An active record with the same key values, such as the same phone number or employee number. */
export function sameKey(spaceId: string, kind: RecordType, values: Record<string, FieldValue>, except?: string): SpaceRecord | undefined {
  if (kind.key.length === 0 || kind.key.some((key) => !filled(values[key]))) return undefined
  // Don't apply the UI's 1000-card limit. A partial confirmation can also leave the key pending.
  const rows = store().prepare(`SELECT ${COLUMNS} FROM records WHERE space_id = ? AND state != 'archived' ORDER BY updated_at DESC`)
  for (const row of rows.iterate(spaceId)) {
    if (row.id === except) continue
    const record = toRecord(row)
    const known = kind.key.every((key) => filled(record.values[key])) ? record.values : { ...proposedValues(record), ...record.values }
    if (kind.key.every((key) => {
      const normalize = key === 'phone' ? phoneKey : normalized
      return filled(known[key]) && normalize(known[key]) === normalize(values[key])
    })) return record
  }
}

const titleOf = (kind: RecordType, values: Record<string, FieldValue>) => (filled(values[kind.title]) ? valueText(values[kind.title]) : '')

function saveValues(record: SpaceRecord, values: Record<string, FieldValue>, actor: { name: string; via: 'user' | 'agent' }, source: { id: string | null; name: string }, state: 'confirmed' | 'proposed') {
  const insert = store().prepare(
    'INSERT INTO record_values (record_id, field, value, source, source_name, state, by_name, via, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
  const now = Date.now()
  for (const [field, value] of Object.entries(values)) {
    if (state === 'confirmed') store().prepare(`UPDATE record_values SET state = 'replaced' WHERE record_id = ? AND field = ? AND state = 'confirmed'`).run(record.id, field)
    insert.run(record.id, field, JSON.stringify(value), source.id, source.name.slice(0, 200), state, actor.name, actor.via, now)
  }
}

export type NewRecord = { record: SpaceRecord; duplicate?: undefined } | { record?: undefined; duplicate: SpaceRecord }

/**
 * Adds a record. A person's values take effect; the agent's make a draft
 * whose values are proposals. A record whose key matches an active one is
 * refused with that record, unless `force`, so people merge rather than
 * keep two files on one person.
 */
export function createRecord(
  space: Space,
  actor: { id: number; name: string; via: 'user' | 'agent'; private: boolean },
  input: unknown,
  source: { id: string | null; name: string } = { id: null, name: '' },
  force = false
): NewRecord {
  const kind = kindOf(space.id)
  const values = readValues(kind, input, actor.private || actor.via === 'agent')
  if (Object.keys(values).length === 0) throw new BoxProblem('give at least one value')
  const duplicate = sameKey(space.id, kind, values)
  if (duplicate && !force) return { duplicate }
  const database = store()
  const now = Date.now()
  const id = crypto.randomUUID()
  // A follow-up drafts a record while accepting a suggestion, inside that transaction.
  const own = !database.isTransaction
  if (own) database.exec('BEGIN IMMEDIATE')
  try {
    const { next } = database.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM records WHERE space_id = ?').get(space.id) as { next: number }
    const state = actor.via === 'agent' ? 'draft' : 'active'
    database
      .prepare(
        `INSERT INTO records (id, space_id, workspace_id, number, title, "values", state, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, space.id, space.workspace_id, next, titleOf(kind, values), JSON.stringify(actor.via === 'agent' ? {} : values), state, actor.id, actor.name, now, now)
    const record = findRecord(space.id, id)!
    saveValues(record, values, actor, source, actor.via === 'agent' ? 'proposed' : 'confirmed')
    if (own) database.exec('COMMIT')
  } catch (error) {
    if (own) database.exec('ROLLBACK')
    throw error
  }
  return { record: findRecord(space.id, id)! }
}

function rewrite(record: SpaceRecord, kind: RecordType, values: Record<string, FieldValue>, version?: unknown): SpaceRecord {
  const title = titleOf(kind, values) || record.title
  const result = store()
    .prepare(`UPDATE records SET "values" = ?, title = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`)
    .run(JSON.stringify(values), title, Date.now(), record.id, version === undefined ? record.version : (version as number))
  if (result.changes !== 1) throw new BoxProblem('the record changed since you opened it; reload it', 409)
  return findRecord(record.space_id, record.id)!
}

/** A person sets values; they take effect at once, and the old ones stay in the history. */
export function editRecord(user: GatewayUser, space: Space, record: SpaceRecord, input: unknown, version: unknown, source: { id: string | null; name: string } = { id: null, name: '' }): SpaceRecord {
  if (!canWrite(user, space)) throw new BoxProblem('you can only view this space', 403)
  const kind = kindOf(space.id)
  const values = readValues(kind, input, seesPrivate(user, space))
  const cleared = Object.entries(input as Record<string, unknown>).filter(([, raw]) => raw === null || raw === '').map(([key]) => key)
  const next = { ...record.values, ...values }
  for (const key of cleared) delete next[key]
  const duplicate = sameKey(space.id, kind, next, record.id)
  if (duplicate) throw new BoxProblem(`#${duplicate.number} ${duplicate.title} already has these details`, 409)
  saveValues(record, values, { name: user.username, via: 'user' }, source, 'confirmed')
  return rewrite(record, kind, next, version)
}

/**
 * Ebox proposes values it read, with the file they came from. Values equal to
 * the current ones are left alone; others wait for a person beside the current value.
 */
export function proposeValues(space: Space, record: SpaceRecord, agent: string, input: unknown, source: { id: string | null; name: string }): number {
  const kind = kindOf(space.id)
  const values = readValues(kind, input, true)
  const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => normalized(record.values[key]) !== normalized(value)))
  // The same proposal twice is one proposal.
  const open = store().prepare(`SELECT field, value FROM record_values WHERE record_id = ? AND state = 'proposed'`).all(record.id) as { field: string; value: string }[]
  for (const row of open) if (row.value === JSON.stringify(changed[row.field])) delete changed[row.field]
  saveValues(record, changed, { name: agent, via: 'agent' }, source, 'proposed')
  if (Object.keys(changed).length > 0) store().prepare('UPDATE records SET updated_at = ? WHERE id = ?').run(Date.now(), record.id)
  return Object.keys(changed).length
}

/** A person takes or rejects a proposed value. Taking it replaces the current value; the history keeps both. */
export function decideValue(user: GatewayUser, space: Space, record: SpaceRecord, valueId: number, accept: boolean): SpaceRecord {
  if (!canWrite(user, space)) throw new BoxProblem('you can only view this space', 403)
  const row = store().prepare(`SELECT * FROM record_values WHERE id = ? AND record_id = ? AND state = 'proposed'`).get(valueId, record.id) as
    | Record<string, unknown>
    | undefined
  if (!row) throw new BoxProblem('this value is no longer waiting', 409)
  const kind = kindOf(space.id)
  const field = String(row.field)
  if (kind.private?.includes(field) && !seesPrivate(user, space)) throw new BoxProblem('only the Space’s managers decide this field', 403)
  if (!accept) {
    store().prepare(`UPDATE record_values SET state = 'rejected', decided_by = ? WHERE id = ?`).run(user.username, valueId)
    return findRecord(space.id, record.id)!
  }
  const value = JSON.parse(String(row.value)) as FieldValue
  const next = { ...record.values, [field]: value }
  const duplicate = sameKey(space.id, kind, next, record.id)
  if (duplicate) throw new BoxProblem(`#${duplicate.number} ${duplicate.title} already has these details`, 409)
  store().prepare(`UPDATE record_values SET state = 'replaced' WHERE record_id = ? AND field = ? AND state = 'confirmed'`).run(record.id, field)
  store().prepare(`UPDATE record_values SET state = 'confirmed', decided_by = ? WHERE id = ?`).run(user.username, valueId)
  // Other proposals for the field lose to the one chosen.
  store().prepare(`UPDATE record_values SET state = 'rejected', decided_by = ? WHERE record_id = ? AND field = ? AND state = 'proposed'`).run(user.username, record.id, field)
  const saved = rewrite(record, kind, next)
  if (saved.state === 'draft') store().prepare(`UPDATE records SET state = 'active' WHERE id = ?`).run(record.id)
  return findRecord(space.id, record.id)!
}

/** A person keeps a draft record Ebox made, taking all its proposals, or discards it. */
export function confirmRecord(user: GatewayUser, space: Space, record: SpaceRecord, keep: boolean): SpaceRecord | null {
  if (!canWrite(user, space)) throw new BoxProblem('you can only view this space', 403)
  if (record.state !== 'draft') throw new BoxProblem('this record is not a draft', 409)
  if (!keep) {
    store().prepare(`UPDATE records SET state = 'archived' WHERE id = ?`).run(record.id)
    return null
  }
  const kind = kindOf(space.id)
  const proposals = store().prepare(`SELECT id, field, value FROM record_values WHERE record_id = ? AND state = 'proposed' ORDER BY id`).all(record.id) as {
    id: number
    field: string
    value: string
  }[]
  const values: Record<string, FieldValue> = { ...record.values }
  for (const proposal of proposals) {
    if (kind.private?.includes(proposal.field) && !seesPrivate(user, space)) throw new BoxProblem('only the Space’s managers confirm private fields', 403)
    if (Object.hasOwn(values, proposal.field)) throw new BoxProblem('choose between competing readings before confirming', 409)
    values[proposal.field] = JSON.parse(proposal.value) as FieldValue
  }
  const duplicate = sameKey(space.id, kind, values, record.id)
  if (duplicate) throw new BoxProblem(`#${duplicate.number} ${duplicate.title} already has these details; merge them instead`, 409)
  store().prepare(`UPDATE record_values SET state = 'confirmed', decided_by = ? WHERE record_id = ? AND state = 'proposed'`).run(user.username, record.id)
  store().prepare(`UPDATE records SET state = 'active' WHERE id = ?`).run(record.id)
  return rewrite(findRecord(space.id, record.id)!, kind, values)
}

export function archiveRecord(user: GatewayUser, space: Space, record: SpaceRecord): void {
  if (spaceRole(user, space) !== 'manager') throw new BoxProblem('only the Space’s managers archive records', 403)
  store().prepare(`UPDATE records SET state = 'archived', updated_at = ? WHERE id = ?`).run(Date.now(), record.id)
}

/** Ties a task to the record it is about, so the record lists it. */
export function linkTask(space: Space, task: Task, record: SpaceRecord | null): void {
  if (task.space_id !== space.id) throw new BoxProblem('the task is in another Space')
  store().prepare('UPDATE tasks SET record_id = ? WHERE thread_id = ?').run(record?.id ?? null, task.thread_id)
}

export type TrackedDate = { record: SpaceRecord; field: BoxField; date: string; task: Task; space: Space }

/**
 * Dates the Box tracks on its records, such as a permit's expiry or the end of
 * probation, become draft tasks `days` before the date, once per date; a
 * changed date drafts again. The record's creator confirms them.
 */
export function trackDates(now: number, spaceOf: (id: string) => Space | undefined): TrackedDate[] {
  const result: TrackedDate[] = []
  const today = new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const spaces = store().prepare(`SELECT DISTINCT space_id FROM records WHERE state = 'active'`).all() as { space_id: string }[]
  for (const { space_id } of spaces) {
    const kind = boxOf(space_id).definition.records
    const space = spaceOf(space_id)
    if (!kind?.track || !space) continue
    for (const record of spaceRecords(space_id)) {
      if (record.state !== 'active') continue
      for (const rule of kind.track) {
        const date = record.values[rule.field]
        if (typeof date !== 'string' || date < today) continue
        const start = new Date(Date.parse(`${date}T00:00:00Z`) - rule.days * DAY).toISOString().slice(0, 10)
        if (start > today) continue
        const done = store().prepare('SELECT 1 FROM record_tracks WHERE record_id = ? AND field = ? AND date = ?').get(record.id, rule.field, date)
        if (done) continue
        const field = kind.fields.find((item) => item.id === rule.field)!
        const thread = createThread(record.created_by, `${record.title || kind.label} · ${field.label} ${date}`, DEFAULT_MODEL, space_id)
        const task = draftTask(thread, space, { id: record.created_by, name: record.created_by_name }, date, `${kind.label} #${record.number} ${record.title}: ${field.label} ${date}`)
        store().prepare('UPDATE tasks SET record_id = ? WHERE thread_id = ?').run(record.id, task.thread_id)
        store().prepare('INSERT INTO record_tracks (record_id, field, date, thread_id) VALUES (?, ?, ?, ?)').run(record.id, rule.field, date, task.thread_id)
        result.push({ record, field, date, task: findTask(task.thread_id)!, space })
      }
    }
  }
  return result
}

/** The next tracked dates across a Space's records, for the Box's timeline. */
export function upcomingDates(spaceId: string, days = 120): { record_id: string; number: number; title: string; field: string; label: string; date: string }[] {
  const kind = boxOf(spaceId).definition.records
  if (!kind?.track) return []
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const until = new Date(Date.now() + days * DAY).toISOString().slice(0, 10)
  return spaceRecords(spaceId)
    .flatMap((record) =>
      kind.track!.flatMap((rule) => {
        const date = record.values[rule.field]
        if (typeof date !== 'string' || date > until) return []
        const label = kind.fields.find((field) => field.id === rule.field)?.label ?? rule.field
        return [{ record_id: record.id, number: record.number, title: record.title, field: rule.field, label, date }]
      })
    )
    .filter((item) => item.date >= new Date(Date.parse(today) - 30 * DAY).toISOString().slice(0, 10))
    .sort((a, b) => a.date.localeCompare(b.date))
}
