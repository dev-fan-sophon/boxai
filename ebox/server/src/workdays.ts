import { db } from './store.ts'

/**
 * A team's working calendar: which weekdays it works and its public holidays.
 * Stage time limits count working days on it, so a request filed before Tết
 * is not late on the first day back. New teams start with Vietnam's public
 * holidays; admins correct them when the government sets the year's dates.
 */

export type Holiday = { date: string; name: string }
export type WorkCalendar = { saturday: boolean; holidays: Holiday[] }

const DAY = 24 * 60 * 60 * 1000
const VN = 7 * 60 * 60 * 1000
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Vietnam's public holidays as announced or expected; Tết and the Hùng Kings' day follow the lunar calendar. */
export const VIETNAM_HOLIDAYS: Holiday[] = [
  { date: '2026-01-01', name: 'Tết Dương lịch' },
  ...['2026-02-14', '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22'].map((date) => ({ date, name: 'Tết Nguyên đán' })),
  { date: '2026-04-27', name: 'Giỗ Tổ Hùng Vương' },
  { date: '2026-04-30', name: 'Ngày Giải phóng' },
  { date: '2026-05-01', name: 'Quốc tế Lao động' },
  { date: '2026-09-01', name: 'Quốc khánh' },
  { date: '2026-09-02', name: 'Quốc khánh' },
  { date: '2027-01-01', name: 'Tết Dương lịch' },
  ...['2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11'].map((date) => ({ date, name: 'Tết Nguyên đán' })),
  { date: '2027-04-16', name: 'Giỗ Tổ Hùng Vương' },
  { date: '2027-04-30', name: 'Ngày Giải phóng' },
  { date: '2027-05-01', name: 'Quốc tế Lao động' },
  { date: '2027-09-02', name: 'Quốc khánh' },
  { date: '2027-09-03', name: 'Quốc khánh' },
]

export class CalendarProblem extends Error {
  readonly status = 400 as const
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`CREATE TABLE IF NOT EXISTS work_calendars (workspace_id INTEGER PRIMARY KEY, calendar TEXT NOT NULL)`)
  ready = true
  return database
}

export function workCalendar(workspaceId: number | null | undefined): WorkCalendar {
  if (!workspaceId) return { saturday: false, holidays: VIETNAM_HOLIDAYS }
  const row = store().prepare('SELECT calendar FROM work_calendars WHERE workspace_id = ?').get(workspaceId) as { calendar: string } | undefined
  return row ? (JSON.parse(row.calendar) as WorkCalendar) : { saturday: false, holidays: VIETNAM_HOLIDAYS }
}

export function setWorkCalendar(workspaceId: number, input: unknown): WorkCalendar {
  const raw = (input ?? {}) as Record<string, unknown>
  if (!Array.isArray(raw.holidays) || raw.holidays.length > 200) throw new CalendarProblem('holidays is a list of at most 200 days')
  const seen = new Set<string>()
  const holidays: Holiday[] = []
  for (const item of raw.holidays as Record<string, unknown>[]) {
    const date = String(item?.date ?? '')
    if (!DATE.test(date) || Number.isNaN(Date.parse(date))) throw new CalendarProblem('a holiday date is YYYY-MM-DD')
    if (seen.has(date)) continue
    seen.add(date)
    holidays.push({ date, name: String(item?.name ?? '').trim().slice(0, 60) })
  }
  holidays.sort((a, b) => a.date.localeCompare(b.date))
  const calendar: WorkCalendar = { saturday: raw.saturday === true, holidays }
  store()
    .prepare('INSERT INTO work_calendars (workspace_id, calendar) VALUES (?, ?) ON CONFLICT (workspace_id) DO UPDATE SET calendar = excluded.calendar')
    .run(workspaceId, JSON.stringify(calendar))
  return calendar
}

const vnDate = (time: number) => new Date(time + VN).toISOString().slice(0, 10)

export function isWorkday(calendar: WorkCalendar, date: string, holidays = new Set(calendar.holidays.map((day) => day.date))): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (weekday === 0 || (weekday === 6 && !calendar.saturday)) return false
  return !holidays.has(date)
}

/**
 * Working days that have fully passed between `from` and `now`, in Vietnam
 * time. The day something starts does not count, so a task filed on Friday
 * afternoon with a one-day limit is due by the end of Monday.
 */
export function workdaysBetween(calendar: WorkCalendar, from: number, now: number): number {
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  const today = vnDate(now)
  let count = 0
  for (let time = from + DAY, guard = 0; vnDate(time) < today && guard < 800; time += DAY, guard++) {
    if (isWorkday(calendar, vnDate(time), holidays)) count++
  }
  return count
}

/** The Vietnam date `days` working days after `from`: when a stage's time limit runs out. */
export function addWorkdays(calendar: WorkCalendar, from: number, days: number): string {
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  let time = from
  for (let left = days, guard = 0; left > 0 && guard < 800; guard++) {
    time += DAY
    if (isWorkday(calendar, vnDate(time), holidays)) left--
  }
  return vnDate(time)
}
