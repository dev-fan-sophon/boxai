import { boxOf, BoxProblem, editTask, rolesIn, spaceTasks, startTask } from './box.ts'
import type { BoxDefinition, FieldValue, Task } from './box.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import type { GatewayUser, TeamMember } from './gateway.ts'
import { spaceRecords } from './records.ts'
import type { SpaceRecord } from './records.ts'
import { canManage, canWrite, listSpaces } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread } from './store.ts'
import type { Thread } from './store.ts'
import { isWorkday, workCalendar } from './workdays.ts'

/**
 * Leave on the leave desk: a request in one sentence becomes a task its
 * approver decides, and the days taken add up from approved requests on top
 * of the balance imported from Excel. Employees see their own days, an
 * approver sees the people who report to them, HR and the desk's managers
 * see everyone.
 */

/** In the order the template lists its options, so a kind reads the same in every language. */
export const LEAVE_KINDS = ['annual', 'sick', 'personal', 'maternity', 'other'] as const
export type LeaveKind = (typeof LEAVE_KINDS)[number]

const DAY = 24 * 60 * 60 * 1000
const DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_SPAN_DAYS = 400

export const isLeaveDesk = (spaceId: string) => boxOf(spaceId).definition.template === 'leave'
/** The team's leave desk, as far as this person may see it. */
export const leaveDesk = (user: GatewayUser): Space | undefined => listSpaces(user).filter((space) => isLeaveDesk(space.id)).at(-1)

const kindsOf = (definition: BoxDefinition) => definition.fields.find((field) => field.id === 'kind')?.options ?? []
const kindOf = (definition: BoxDefinition, value: FieldValue | undefined): LeaveKind => LEAVE_KINDS[kindsOf(definition).indexOf(String(value))] ?? 'other'

/** The working days from `from` to `to`, both included; maternity leave counts them too, the law's months are HR's to check. */
export function leaveWorkdays(workspaceId: number, from: string, to: string): number {
  if (!DATE.test(from) || !DATE.test(to)) throw new BoxProblem('a date is YYYY-MM-DD')
  const [start, end] = [Date.parse(from), Date.parse(to)]
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) throw new BoxProblem('the last day is before the first')
  if (end - start > MAX_SPAN_DAYS * DAY) throw new BoxProblem('that is more than a year of leave')
  const calendar = workCalendar(workspaceId)
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  let days = 0
  for (let at = start; at <= end; at += DAY) if (isWorkday(calendar, new Date(at).toISOString().slice(0, 10), holidays)) days += 1
  return days
}

type Person = { id: number; name: string }
const personOf = (value: FieldValue | undefined): Person | null => (typeof value === 'object' && 'id' in value ? { id: value.id, name: value.name } : null)
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim()

/** Someone's balance record: bound to their account, or the only one with their email or name. */
function balanceOf(records: SpaceRecord[], member: { user_id: number; names: string[]; email?: string }, year: number): SpaceRecord | undefined {
  const forYear = records.filter((record) => record.state === 'active' && (typeof record.values.year !== 'number' || record.values.year === year))
  const bound = forYear.find((record) => record.user_id === member.user_id)
  if (bound) return bound
  const free = forYear.filter((record) => record.user_id === null)
  const email = member.email && free.filter((record) => String(record.values.email ?? '').toLowerCase() === member.email!.toLowerCase())
  if (email && email.length === 1) return email[0]
  const named = free.filter((record) => member.names.some((name) => name && plain(name) === plain(String(record.values.name ?? ''))))
  return named.length === 1 ? named[0] : undefined
}

const asMember = (person: { user_id: number; username: string; display_name?: string; email?: string }) => ({ user_id: person.user_id, names: [person.display_name ?? '', person.username], email: person.email })

export type LeaveInput = { kind: LeaveKind; from: string; to: string; reason?: string }

/**
 * Files a request for `user`, in the conversation's own task when it is one of the leave desk's, else
 * as a new one. It goes to their approver when the balance sheet names one, and nobody approves it here.
 */
export function requestLeave(user: GatewayUser, space: Space, input: LeaveInput, team: TeamMember[], own?: { thread: Thread; task: Task }): { task: Task; days: number } {
  if (!canWrite(user, space)) throw new BoxProblem('you can only view this space', 403)
  const { definition } = boxOf(space.id)
  const days = leaveWorkdays(space.workspace_id, input.from, input.to)
  if (days === 0) throw new BoxProblem('those days are already days off')
  const kind = kindsOf(definition)[LEAVE_KINDS.indexOf(input.kind)]
  if (!kind) throw new BoxProblem('unknown kind of leave')
  const mine = spaceTasks(space.id, 5000).filter((task) => task.thread_id !== own?.task.thread_id && takes(definition, task) && personOf(task.fields.employee)?.id === user.id)
  const clash = mine.find((task) => String(task.fields.from) <= input.to && String(task.fields.to) >= input.from)
  if (clash) throw new BoxProblem(`#${clash.number} already covers ${clash.fields.from} to ${clash.fields.to}`, 409)

  const member = team.find((item) => item.user_id === user.id)
  const name = member?.display_name || user.username
  let task = own?.task
  if (!task) {
    const thread = createThread(user.id, `${name} · ${kind} · ${input.from === input.to ? input.from : `${input.from} → ${input.to}`}`, DEFAULT_MODEL, space.id)
    addParticipant(thread.id, user.id, user.username)
    task = startTask(thread, space, { id: user.id, name: user.username })
  }
  const fields = { employee: { id: user.id, name }, kind, from: input.from, to: input.to, days, ...(input.reason ? { reason: input.reason } : {}) }
  task = editTask(user, space, task, { fields, ...(own ? { title: `${name} · ${kind} · ${input.from === input.to ? input.from : `${input.from} → ${input.to}`}` } : {}) }, task.version)
  const approver = personOf(balanceOf(spaceRecords(space.id), asMember(member ?? { user_id: user.id, username: user.username }), Number(input.from.slice(0, 4)))?.values.manager)
  if (approver && approver.id !== user.id && task.assignee_id === null) task = assignApprover(space, task, approver)
  return { task, days }
}

/** The balance sheet names who approves someone's leave; that person gets the request. */
function assignApprover(space: Space, task: Task, approver: Person): Task {
  const manager: GatewayUser = { id: space.created_by, username: 'Ebox', role: 1, group: 'default', workspace: { id: space.workspace_id, name: '', short_name: '', status: 1, role: 'admin' } }
  return editTask(manager, space, task, { assignee: approver }, task.version)
}

/** Whether a task holds days: waiting for an answer, or approved. */
function takes(definition: BoxDefinition, task: Task): boolean {
  return (task.stage === 'requested' || task.stage === 'approved') && typeof task.fields.from === 'string' && typeof task.fields.to === 'string' && definition.stages.some((stage) => stage.id === task.stage)
}

export type LeaveDays = {
  user_id: number
  name: string
  year: number
  /** Approved working days by kind, days used before Ebox included in annual. */
  taken: Record<LeaveKind, number>
  waiting: number
  entitlement: number | null
  /** Annual days left; null without an imported balance. */
  left: number | null
  requests: { number: number; thread_id: string; kind: LeaveKind; from: string; to: string; days: number; stage: string }[]
}

/** One person's leave in a year, counted from the desk's own records. */
export function leaveDays(space: Space, person: { user_id: number; username: string; display_name?: string; email?: string }, year: number): LeaveDays {
  const { definition } = boxOf(space.id)
  const taken = Object.fromEntries(LEAVE_KINDS.map((kind) => [kind, 0])) as Record<LeaveKind, number>
  const [first, last] = [`${year}-01-01`, `${year}-12-31`]
  const requests: LeaveDays['requests'] = []
  let waiting = 0
  for (const task of spaceTasks(space.id, 5000)) {
    if (!takes(definition, task) || personOf(task.fields.employee)?.id !== person.user_id) continue
    const [from, to] = [String(task.fields.from), String(task.fields.to)]
    if (to < first || from > last) continue
    const kind = kindOf(definition, task.fields.kind)
    // HR may correct the days, such as half a day; a request across New Year is split by the calendar.
    const whole = from >= first && to <= last && typeof task.fields.days === 'number'
    const days = whole ? (task.fields.days as number) : leaveWorkdays(space.workspace_id, from < first ? first : from, to > last ? last : to)
    if (task.stage === 'approved') taken[kind] += days
    else waiting += days
    requests.push({ number: task.number, thread_id: task.thread_id, kind, from, to, days, stage: task.stage })
  }
  const balance = balanceOf(spaceRecords(space.id), asMember(person), year)
  const number = (value: FieldValue | undefined) => (typeof value === 'number' ? value : null)
  taken.annual += number(balance?.values.used_before) ?? 0
  const entitlement = number(balance?.values.entitlement)
  return {
    user_id: person.user_id,
    name: person.display_name || person.username,
    year,
    taken,
    waiting,
    entitlement,
    left: entitlement === null ? null : entitlement - taken.annual,
    requests: requests.sort((a, b) => a.from.localeCompare(b.from)),
  }
}

/** Whether `reader` may know `personId`'s leave: their own, their reports', or everyone's for HR and the desk's managers. */
export function mayKnowLeave(reader: GatewayUser, space: Space, person: { user_id: number; username: string; display_name?: string; email?: string }): boolean {
  if (reader.workspace?.id !== space.workspace_id) return false
  if (reader.id === person.user_id || canManage(reader, space) || rolesIn(space, reader.id).includes('hr')) return true
  return personOf(balanceOf(spaceRecords(space.id), asMember(person), new Date().getFullYear())?.values.manager)?.id === reader.id
}

/** What the desk's page shows someone: their own days, and who among the people they answer for is off. */
export function leaveOverview(user: GatewayUser, space: Space, team: TeamMember[], year: number) {
  const known = team.filter((member) => mayKnowLeave(user, space, member))
  const people = known.map((member) => leaveDays(space, member, year))
  return { year, me: people.find((person) => person.user_id === user.id) ?? null, people: people.filter((person) => person.user_id !== user.id && (person.requests.length > 0 || person.entitlement !== null)) }
}
