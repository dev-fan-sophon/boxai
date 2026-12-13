import { blockedBy, boxOf, DRAFT, spaceTasks } from './box.ts'
import type { BoxDefinition, Task } from './box.ts'
import { prefsOf, inQuietHours } from './prefs.ts'
import { db } from './store.ts'
import { isWorkday, workCalendar } from './workdays.ts'

/**
 * The open tasks of a desk that need follow-up: past due, waiting on a required
 * field, or possibly a duplicate. Ebox reminds the people whose task has waited
 * a day for information. There is nothing to configure.
 */

const DAY = 86_400_000
const VN = 7 * 3_600_000

export type Attention = {
  thread: string
  number: number
  title: string
  stage: string
  /** Days past its due date; 0 when it is not late. */
  late: number
  /** The required fields its next step still waits for. */
  missing: string[]
  duplicate: boolean
}

/** The open tasks that need follow-up, the latest and most blocked first. */
export function deskAttention(definition: BoxDefinition, tasks: Task[], now: number): Attention[] {
  const final = new Set(definition.stages.filter((stage) => stage.final).map((stage) => stage.id))
  return tasks
    .filter((task) => task.stage !== DRAFT && !final.has(task.stage))
    .map((task) => ({
      thread: task.thread_id,
      number: task.number,
      title: task.title,
      stage: task.stage,
      late: task.due_at !== null && task.due_at < now ? Math.ceil((now - task.due_at) / DAY) : 0,
      missing: blockedBy(definition, task),
      duplicate: !!task.duplicate_of,
    }))
    .filter((item) => item.late > 0 || item.missing.length > 0 || item.duplicate)
    .sort((a, b) => b.late - a.late || b.missing.length - a.missing.length || a.number - b.number)
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  // The last day a desk's reminders went out.
  database.exec('CREATE TABLE IF NOT EXISTS desk_watch (space_id TEXT PRIMARY KEY, last_day TEXT)')
  ready = true
  return database
}

const reminders = {
  en: 'Review missing information', vi: 'Kiểm tra thông tin còn thiếu', zh: '请补充缺失的资料',
  fr: 'Vérifiez les informations manquantes', ja: '不足している情報を確認してください', ru: 'Проверьте недостающие сведения',
}

/**
 * Reminders for tasks that have waited a day for a required field: one per responsible person
 * per desk per workday, during working hours, under that person's own notification settings.
 * No task data goes on the lock screen.
 */
export function followUps(now: number) {
  const date = new Date(now + VN)
  const day = date.toISOString().slice(0, 10)
  const notices: { userId: number; title: string; body: string; url: string; tag: string }[] = []
  if (date.getUTCHours() < 9 || date.getUTCHours() >= 17) return notices
  const database = store()
  const desks = database.prepare(`SELECT s.id, s.workspace_id FROM spaces s LEFT JOIN desk_watch w ON w.space_id = s.id
    WHERE s.archived = 0 AND (w.last_day IS NULL OR w.last_day <> ?)`).all(day) as { id: string; workspace_id: number }[]
  const done = database.prepare('INSERT INTO desk_watch (space_id, last_day) VALUES (?, ?) ON CONFLICT(space_id) DO UPDATE SET last_day = excluded.last_day')
  for (const desk of desks) {
    if (!isWorkday(workCalendar(desk.workspace_id), day)) continue
    const { definition } = boxOf(desk.id)
    const tasks = spaceTasks(desk.id, -1)
    const blocked = new Set(deskAttention(definition, tasks, now).filter((item) => item.missing.length > 0).map((item) => item.thread))
    const owners = new Map<number, string[]>()
    for (const task of tasks) {
      if (!blocked.has(task.thread_id) || task.updated_at > now - DAY) continue
      const id = task.assignee_id ?? (task.stage === definition.stages[0]?.id ? task.requester_id : null)
      if (!id) continue
      owners.set(id, [...(owners.get(id) ?? []), task.thread_id])
    }
    for (const [userId, threads] of owners) {
      const prefs = prefsOf(userId)
      if (!prefs.notify.due || inQuietHours(prefs, now)) continue
      notices.push({ userId, title: 'Ebox', body: reminders[prefs.lang ?? 'vi'],
        url: threads.length === 1 ? `/ebox/t/${threads[0]}` : `/ebox/s/${desk.id}`, tag: `missing-${desk.id}-${day}` })
    }
    done.run(desk.id, day)
  }
  return notices
}
