import { boxOf, BoxProblem, editTask, fileFields, readValue, startTask } from './box.ts'
import type { FieldValue, Task } from './box.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import type { GatewayUser } from './gateway.ts'
import { canManage } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, db } from './store.ts'

/**
 * Work that comes back, such as a monthly extinguisher check: Ebox or a
 * person proposes the rhythm, a manager confirms it, and on each date the
 * desk gets the task with its owner and due date. Reminders and overdue
 * notices then work as for any other task.
 */

export const RHYTHMS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type Rhythm = (typeof RHYTHMS)[number]
export type Repeat = {
  id: string
  space_id: string
  title: string
  every: Rhythm
  /** The date the next task is made, Vietnam time. */
  next_on: string
  /** The day of the month it was set for, so 31 stays the month's last day after February. */
  anchor: number
  due_days: number
  assignee_id: number | null
  assignee_name: string | null
  fields: Record<string, FieldValue>
  state: 'proposed' | 'active' | 'stopped'
  reason: string
  by_id: number
  by_name: string
  created_at: number
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY = 24 * 60 * 60 * 1000

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS task_repeats (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      title TEXT NOT NULL,
      every TEXT NOT NULL,
      next_on TEXT NOT NULL,
      anchor INTEGER NOT NULL,
      due_days INTEGER NOT NULL,
      assignee_id INTEGER,
      assignee_name TEXT,
      fields TEXT NOT NULL DEFAULT '{}',
      state TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      by_id INTEGER NOT NULL,
      by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_repeats_next ON task_repeats (state, next_on);
  `)
  ready = true
  return database
}

const toRepeat = (row: Record<string, unknown>): Repeat => ({ ...(row as unknown as Repeat), fields: JSON.parse(String(row.fields)) as Repeat['fields'] })

/** The desk's rhythms: the ones in force and the ones that wait for a manager. */
export function spaceRepeats(spaceId: string): Repeat[] {
  return (store().prepare(`SELECT * FROM task_repeats WHERE space_id = ? AND state != 'stopped' ORDER BY state = 'proposed' DESC, next_on`).all(spaceId) as Record<string, unknown>[]).map(toRepeat)
}

/** The date after `date` in the rhythm. A 31st falls on the last day of shorter months. */
export function nextDate(date: string, every: Rhythm, anchor: number): string {
  if (every === 'day' || every === 'week') return new Date(Date.parse(date) + (every === 'day' ? 1 : 7) * DAY).toISOString().slice(0, 10)
  const [year, month] = date.split('-').map(Number) as [number, number]
  const index = year * 12 + (month - 1) + { month: 1, quarter: 3, year: 12 }[every]
  const [y, m] = [Math.floor(index / 12), index % 12]
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(anchor, last))).toISOString().slice(0, 10)
}

export const vietnamToday = (now: number) => new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

export type RepeatInput = { title: unknown; every: unknown; first_on: unknown; due_days?: unknown; assignee?: { id: number; name: string } | null; fields?: Record<string, unknown>; reason?: unknown }

export function proposeRepeat(space: Space, by: { id: number; name: string }, input: RepeatInput, now = Date.now()): Repeat {
  const title = String(input.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  if (!title) throw new BoxProblem('the title is empty')
  if (!(RHYTHMS as readonly unknown[]).includes(input.every)) throw new BoxProblem(`every is one of ${RHYTHMS.join(', ')}`)
  const first = String(input.first_on ?? '')
  if (!DATE.test(first) || Number.isNaN(Date.parse(first))) throw new BoxProblem('a date is YYYY-MM-DD')
  if (first < vietnamToday(now)) throw new BoxProblem('the first date has passed')
  const due = Math.round(Number(input.due_days ?? 2))
  if (!Number.isFinite(due) || due < 0 || due > 90) throw new BoxProblem('due_days is 0 to 90')
  const definition = boxOf(space.id).definition
  const fields = Object.fromEntries(
    Object.entries(input.fields ?? {}).map(([id, raw]) => {
      const field = definition.fields.find((item) => item.id === id)
      if (!field) throw new BoxProblem(`unknown field ${id}`)
      return [id, readValue(field, raw)]
    })
  )
  if (spaceRepeats(space.id).some((repeat) => repeat.title.toLowerCase() === title.toLowerCase())) throw new BoxProblem('this already repeats on the desk', 409)
  const id = crypto.randomUUID()
  store()
    .prepare(`INSERT INTO task_repeats (id, space_id, title, every, next_on, anchor, due_days, assignee_id, assignee_name, fields, state, reason, by_id, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?)`)
    .run(id, space.id, title, String(input.every), first, Number(first.slice(8)), due, input.assignee?.id ?? null, input.assignee?.name ?? null, JSON.stringify(fields), String(input.reason ?? '').slice(0, 500), by.id, by.name, now)
  return spaceRepeats(space.id).find((repeat) => repeat.id === id)!
}

/** A manager starts a proposed rhythm, or stops one. The one who confirms answers for the tasks it makes. */
export function decideRepeat(user: GatewayUser, space: Space, id: string, keep: boolean): void {
  if (!canManage(user, space)) throw new BoxProblem('only the space’s managers decide what repeats', 403)
  if (!spaceRepeats(space.id).some((repeat) => repeat.id === id)) throw new BoxProblem('not found', 404)
  if (keep) store().prepare(`UPDATE task_repeats SET state = 'active', by_id = ?, by_name = ? WHERE id = ? AND state = 'proposed'`).run(user.id, user.username, id)
  else store().prepare(`UPDATE task_repeats SET state = 'stopped' WHERE id = ?`).run(id)
}

/** Makes the tasks whose date has come. After an outage the latest date counts once, not every one missed. */
export function makeDueTasks(now: number, spaceOf: (id: string) => Space | undefined): { repeat: Repeat; task: Task }[] {
  const today = vietnamToday(now)
  const due = (store().prepare(`SELECT * FROM task_repeats WHERE state = 'active' AND next_on <= ?`).all(today) as Record<string, unknown>[]).map(toRepeat)
  const made: { repeat: Repeat; task: Task }[] = []
  for (const repeat of due) {
    let [on, next] = [repeat.next_on, nextDate(repeat.next_on, repeat.every, repeat.anchor)]
    while (next <= today) [on, next] = [next, nextDate(next, repeat.every, repeat.anchor)]
    // Moved on first: a failure below must not make the task again every ten minutes.
    if (store().prepare('UPDATE task_repeats SET next_on = ? WHERE id = ? AND next_on = ?').run(next, repeat.id, repeat.next_on).changes !== 1) continue
    const space = spaceOf(repeat.space_id)
    if (!space) continue
    const by = { id: repeat.by_id, name: repeat.by_name }
    const thread = createThread(by.id, `${repeat.title} · ${on}`, DEFAULT_MODEL, space.id)
    addParticipant(thread.id, by.id, by.name)
    const dueOn = new Date(Date.parse(on) + repeat.due_days * DAY).toISOString().slice(0, 10)
    let task = startTask(thread, space, by, dueOn, repeat.title)
    if (repeat.assignee_id) {
      const owner: GatewayUser = { id: space.created_by, username: by.name, role: 1, group: 'default', workspace: { id: space.workspace_id, name: '', short_name: '', status: 1, role: 'admin' } }
      task = editTask(owner, space, task, { assignee: { id: repeat.assignee_id, name: repeat.assignee_name ?? '' } }, task.version)
      addParticipant(thread.id, repeat.assignee_id, repeat.assignee_name ?? '')
    }
    if (Object.keys(repeat.fields).length > 0) task = fileFields(task, repeat.fields)
    made.push({ repeat, task })
  }
  return made
}
