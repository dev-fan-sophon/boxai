import { deskConnections, SYSTEMS } from '../connections.ts'
import type { Connection } from '../connections.ts'
import { store } from './factory.ts'
import type { Output } from './mes.ts'

/**
 * What the factory's MES says the lines made. Whole days are replaced at each
 * reading. The same pieces pass several processes, so only those of the last
 * one are finished goods, and a person says which that is.
 */

/** Earlier output is in the stock list by now. */
export const KEEP_DAYS = 60

export const mesOf = (spaceId: string): Connection | undefined => deskConnections(spaceId).find((item) => SYSTEMS[item.system] === 'mes')

export function keepOutput(connectionId: string, days: { from: string; to: string }, rows: Output[], oldest: string): void {
  store().prepare('DELETE FROM pmc_output WHERE connection_id = ? AND ((date >= ? AND date <= ?) OR date < ?)').run(connectionId, days.from, days.to, oldest)
  const add = store().prepare('INSERT INTO pmc_output (connection_id, date, item, name, work_order, orders, process, equipment, qty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const row of rows) add.run(connectionId, row.date, row.item, row.name, row.work_order, JSON.stringify(row.orders), row.process, row.equipment, row.qty)
}
export function dropOutput(connectionId: string): void {
  store().prepare('DELETE FROM pmc_output WHERE connection_id = ?').run(connectionId)
}
export const hasOutput = (connectionId: string) => store().prepare('SELECT 1 FROM pmc_output WHERE connection_id = ? LIMIT 1').get(connectionId) !== undefined

export type ProcessQuestion = { key: string; kind: 'process'; item: string; processes: { name: string; qty: number }[]; blocking: false }

/** Finished goods by day, and which process to ask about. One answer serves every product that passes that process. */
export function finishedOutput(spaceId: string, known: Map<string, string>): { rows: Output[]; questions: ProcessQuestion[] } {
  const mes = mesOf(spaceId)
  if (!mes) return { rows: [], questions: [] }
  const rows = (store().prepare('SELECT date, item, name, work_order, orders, process, equipment, qty FROM pmc_output WHERE connection_id = ? ORDER BY date, item').all(mes.id) as (Omit<Output, 'orders'> & { orders: string })[]).map((row) => ({ ...row, orders: JSON.parse(row.orders) as string[] }))
  const processes = new Map<string, Map<string, number>>()
  for (const row of rows) {
    const list = processes.get(row.item) ?? new Map<string, number>()
    processes.set(row.item, list.set(row.process, (list.get(row.process) ?? 0) + row.qty))
  }
  const usual = [...known].filter(([key]) => key.startsWith(`process:${mes.id}:`)).map(([, value]) => value)
  const last = new Map<string, string>()
  const questions: ProcessQuestion[] = []
  for (const [item, list] of processes) {
    const key = `process:${mes.id}:${item}`
    const said = known.get(key)
    const process = said !== undefined && list.has(said) ? said : list.size === 1 ? [...list.keys()][0] : usual.find((name) => list.has(name))
    if (process !== undefined) last.set(item, process)
    else questions.push({ key, kind: 'process', item, processes: [...list].map(([name, qty]) => ({ name, qty })), blocking: false })
  }
  return { rows: rows.filter((row) => last.get(row.item) === row.process), questions }
}
