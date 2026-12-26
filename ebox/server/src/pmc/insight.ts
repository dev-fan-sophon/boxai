import { isWorkday } from '../workdays.ts'
import type { WorkCalendar } from '../workdays.ts'
import { compare, makePlan } from './engine.ts'
import type { Plan } from './engine.ts'
import { arrivals, reports, today } from './factory.ts'
import type { Factory, Reason, Report } from './factory.ts'

/** What the desk learns from what happened: suppliers who are often late, and what keeps holding the lines up. */

const DAY = 86_400_000
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!

function workdaysLate(calendar: WorkCalendar, holidays: Set<string>, promised: string, came: string): number {
  let days = 0
  for (let time = Date.parse(promised) + DAY; time <= Date.parse(came) && days < 60; time += DAY) if (isWorkday(calendar, new Date(time).toISOString().slice(0, 10), holidays)) days++
  return days
}

export type SupplierRecord = { supplier: string; came: number; late: number; usual: number }
export function supplierRecords(spaceId: string, calendar: WorkCalendar): SupplierRecord[] {
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  const by = new Map<string, number[]>()
  for (const row of arrivals(spaceId, today(Date.now() - 180 * DAY))) by.set(row.supplier, [...(by.get(row.supplier) ?? []), workdaysLate(calendar, holidays, row.promised, row.gone_on)])
  return [...by].map(([supplier, days]) => {
    const late = days.filter((value) => value > 0)
    return { supplier, came: days.length, late: late.length, usual: late.length > 0 ? median(late) : 0 }
  })
}

export type Risk = SupplierRecord & { lots: { id: string; item: string; due: string }[]; hits: { id: string; customer: string; late: number | null }[] }
/** Suppliers late at least every other time, whose usual delay would make a promised order late now. */
export function supplierRisks(spaceId: string, factory: Factory, plan: Plan): Risk[] {
  const input = factory.input!
  const [first] = input.workdays as [string]
  const until = performance.now() + 600
  return supplierRecords(spaceId, factory.calendar)
    .filter((record) => record.came >= 3 && record.late * 2 >= record.came)
    .sort((a, b) => b.late / b.came - a.late / a.came)
    .slice(0, 5)
    .flatMap((record) => {
      const lots = input.incoming.filter((lot) => lot.supplier === record.supplier && lot.due >= first)
      if (lots.length === 0 || performance.now() > until) return []
      const slips = (due: string) => input.workdays[Math.max(0, input.workdays.findIndex((day) => day >= due)) + record.usual] ?? due
      const { delayed } = compare(plan, makePlan({ ...input, incoming: input.incoming.map((lot) => (lots.includes(lot) ? { ...lot, due: slips(lot.due) } : lot)) }))
      return delayed.length === 0 ? [] : [{ ...record, lots: lots.map(({ id, item, due }) => ({ id, item, due })), hits: delayed.map(({ id, late }) => ({ id, late, customer: factory.customers.get(id) ?? '' })) }]
    })
}

export type Stops = {
  days: number
  lost: number
  /** The same days before those, to say whether it gets better. */
  before: number
  reasons: { reason: Reason; lost: number; times: number }[]
  /** The same line held up by the same thing at least three times. */
  repeats: { line: string; reason: Reason; lost: number; times: number; items: string[] }[]
}
export function stoppages(spaceId: string, days = 30): Stops {
  const since = today(Date.now() - (days - 1) * DAY)
  const short = (list: Report[]) => list.filter((report): report is Report & { reason: Reason } => report.reason !== null && report.qty < report.target)
  const all = short(reports(spaceId, today(Date.now() - (2 * days - 1) * DAY)))
  const now = all.filter((report) => report.date >= since)
  const lost = (list: Report[]) => list.reduce((sum, report) => sum + report.target - report.qty, 0)
  const group = <K extends string>(key: (report: Report & { reason: Reason }) => K) => {
    const groups = new Map<K, (Report & { reason: Reason })[]>()
    for (const report of now) groups.set(key(report), [...(groups.get(key(report)) ?? []), report])
    return [...groups]
  }
  return {
    days,
    lost: lost(now),
    before: lost(all) - lost(now),
    reasons: group((report) => report.reason).map(([reason, list]) => ({ reason, lost: lost(list), times: list.length })).sort((a, b) => b.lost - a.lost),
    repeats: group((report) => `${report.line}\n${report.reason}`)
      .filter(([, list]) => list.length >= 3)
      .map(([, list]) => ({ line: list[0]!.line, reason: list[0]!.reason, lost: lost(list), times: list.length, items: [...new Set(list.map((report) => report.item))] }))
      .sort((a, b) => b.lost - a.lost)
      .slice(0, 5),
  }
}
