import { call, ConnectProblem, number, text } from './connectors.ts'
import type { Fetch } from './connectors.ts'

/**
 * Reads what the lines made from a factory's MES, never writes to it. Both
 * connectors follow the vendors' published interfaces: Blacklake 3.0 and
 * Xinheyun C300.
 *
 * The same pieces are reported at every process they pass, so output is kept
 * by process and only the one a person named as the last counts as finished.
 * Whole days are read each time and replace what was read before: Xinheyun's
 * records carry no ID, and a corrected record then needs no special care.
 */

export const MES_VENDORS = ['blacklake', 'xinheyun'] as const
export type MesVendor = (typeof MES_VENDORS)[number]
export type MesSettings = { app: string; factory: string }
/** One day's output of an item at one process. `orders` are sales order numbers where the MES knows them. */
export type Output = { date: string; item: string; name: string; work_order: string; orders: string[]; process: string; equipment: string; qty: number }

const HOUR = 3_600_000
const MAX_PAGES = 200
/** Days are Vietnam's, like the plan's. */
const dateOf = (time: number) => new Date(time + 7 * HOUR).toISOString().slice(0, 10)
const startOf = (date: string) => Date.parse(`${date}T00:00:00+07:00`)

type Row = Record<string, unknown>
const record = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {})
const rowsIn = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : [])

const post = (fetcher: Fetch, url: string, body: unknown, headers: Record<string, string> = {}) =>
  call(fetcher, url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((answer) => record(answer.body))

type Reported = Omit<Output, 'date'> & { at: number }

async function readBlacklake(settings: MesSettings, secret: string, from: number, to: number, fetcher: Fetch): Promise<Reported[]> {
  const signed = await post(fetcher, 'https://v3-hw-openapi.blacklake.cn/api/openapi/domain/web/v1/system/_refreshToken', { appKey: settings.app, appSecret: secret, factoryNumber: settings.factory })
  const token = text(record(signed.data).token)
  if (number(signed.code) !== 200 || !token) throw new ConnectProblem('auth', 'the system refused the account')
  const size = 200
  const found: Reported[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const answer = await post(fetcher, 'https://v3-hw.blacklake.cn/api/openapi/domain/web/v1/route/mfg/open/v1/progress_report/_list', { reportTimeFrom: from, reportTimeTo: to, page, size, sorter: [{ field: 'reportTime', order: 'asc' }] }, { access_token: token })
    if (number(answer.code) !== 200) throw new ConnectProblem('rights', 'the output records could not be read')
    const rows = rowsIn(record(answer.data).list)
    for (const row of rows) {
      found.push({
        at: number(row.reportTime),
        item: text(row.mainMaterialCode),
        name: text(row.mainMaterialName),
        work_order: text(row.workOrderCode),
        orders: Array.isArray(row.salesOrderCode) ? row.salesOrderCode.map(text).filter(Boolean) : [],
        process: text(row.processName),
        equipment: rowsIn(row.equipments).map((item) => text(item.name)).filter(Boolean).join(', '),
        qty: number(record(row.reportBaseAmount).amount),
      })
    }
    if (page * size >= number(record(answer.data).total)) return found
  }
  throw new ConnectProblem('failed', 'too many output records')
}

async function readXinheyun(settings: MesSettings, secret: string, from: number, to: number, fetcher: Fetch): Promise<Reported[]> {
  const base = 'https://c2.xinheyun.com/api/open/v3'
  const signed = await post(fetcher, `${base}/token`, { body: { appKey: settings.app, appSecret: secret } })
  const token = text(record(record(signed.data).entity).accessToken)
  if (text(signed.code) !== '0' || !token) throw new ConnectProblem('auth', 'the system refused the account')
  const length = 500
  const found: Reported[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await post(
      fetcher,
      `${base}/job_booking/query`,
      // The end of their range is not said to be left out, so it stops just before the next day.
      { body: { conditions: { jobBookingTime: { conditionType: 'TIME_RANGE', timeRange: { start: from, end: to - 1 } } }, sorts: [{ sortOrder: 'ASC', sortFieldKey: 'jobBookingTime' }], paging: { start: page * length, length } } },
      { Authorization: `Bearer ${token}` }
    )
    if (text(answer.code) !== '0') throw new ConnectProblem('rights', 'the output records could not be read')
    const rows = rowsIn(record(answer.data).list)
    for (const row of rows) {
      // Repairs and rework report pieces that were already counted once.
      if (!['', 'MANUFACTURE', 'CO_PRODUCT'].includes(text(row.workOrderType))) continue
      found.push({
        at: number(row.jobBookingTime),
        item: text(row.productCode),
        name: text(row.productName),
        work_order: text(row.workOrderNumber) || text(row.workOrderCode),
        orders: [],
        process: text(row.procedureName),
        equipment: '',
        qty: number(row.quantity),
      })
    }
    if ((page + 1) * length >= number(record(answer.data).recordsTotal)) return found
  }
  throw new ConnectProblem('failed', 'too many output records')
}

/** Everything reported from one day to another, both included, added up by day, work order, process, and machine. */
export async function readOutput(vendor: MesVendor, settings: MesSettings, secret: string, days: { from: string; to: string }, fetcher: Fetch = fetch): Promise<Output[]> {
  const [from, to] = [startOf(days.from), startOf(days.to) + 24 * HOUR]
  const found = await (vendor === 'blacklake' ? readBlacklake : readXinheyun)(settings, secret, from, to, fetcher)
  const total = new Map<string, Output>()
  for (const { at, ...row } of found) {
    if (!row.item || row.qty <= 0 || at < from || at >= to) continue
    const date = dateOf(at)
    const key = JSON.stringify([date, row.item, row.work_order, row.process, row.equipment])
    const same = total.get(key)
    if (!same) total.set(key, { date, ...row })
    else {
      same.qty += row.qty
      same.orders = [...new Set([...same.orders, ...row.orders])]
    }
  }
  return [...total.values()]
}
