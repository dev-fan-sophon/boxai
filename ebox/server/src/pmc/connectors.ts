import { createHash } from 'node:crypto'

import { readMisa, readOdoo, readSapB1 } from './connectors-vietnam.ts'
import type { BomRow, Kind, Rows } from './sheets.ts'

/**
 * Reads a factory's ERP; the one thing written there is in purchase.ts. The connectors follow the
 * vendors' published interfaces; the two here are Kingdee Cloud Galaxy (K3 Cloud WebAPI) with a
 * signed login, and Yonyou U8 through its open platform. None says what a
 * line makes in a day, and what they leave open Ebox asks a person.
 */

export const VENDORS = ['kingdee', 'u8', 'sap_b1', 'odoo', 'misa'] as const
export type Vendor = (typeof VENDORS)[number]
export type Settings = { url: string; account: string; user: string; app: string; source: string; /** The paired computer that reaches it, when it only answers inside the company's network. */ via?: string }
export type Reading = {
  /** A list the system does not keep is absent, and comes from a file instead. */
  rows: Partial<Pick<Rows, 'orders' | 'bom' | 'stock' | 'incoming' | 'items'>>
  /** Parts lists that use a fixed or stepped quantity, which the plan does not count. */
  skipped: string[]
}
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
/** `computer`: it is offline or unpaired. `permission`: its person did not allow the address. `update`: its Connect is too old. */
export type ConnectError = 'auth' | 'address' | 'connect' | 'rights' | 'failed' | 'computer' | 'permission' | 'certificate' | 'update'
export class ConnectProblem extends Error {
  readonly code: ConnectError
  constructor(code: ConnectError, message: string) {
    super(message)
    this.code = code
  }
}

const MAX_PAGES = 200
export const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim())
export const number = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
export const day = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(text(value))?.[0] ?? ''

export async function call(fetcher: Fetch, url: string, init: RequestInit): Promise<{ body: unknown; response: Response }> {
  let response: Response
  try {
    response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(60_000) })
  } catch (error) {
    if (error instanceof ConnectProblem) throw error
    // The reason may hold the address with its credentials, so only the kind of failure is kept.
    throw new ConnectProblem('connect', 'the system could not be reached')
  }
  if (response.status === 401 || response.status === 403) throw new ConnectProblem('auth', 'the system refused the account')
  if (!response.ok) throw new ConnectProblem(response.status === 404 ? 'address' : 'failed', `the system answered ${response.status}`)
  try {
    return { body: await response.json(), response }
  } catch {
    throw new ConnectProblem('address', 'the answer was not from this system')
  }
}

// ---------------------------------------------------------------------------
// Kingdee

const SERVICE = 'Kingdee.BOS.WebApi.ServicesStub'
const PAGE = 2000

/** The account, user, app, secret, and time, sorted and hashed: the secret itself never travels. */
export function kingdeeSignature(account: string, user: string, app: string, secret: string, time: string): string {
  return createHash('sha256').update([account, user, app, secret, time].sort().join('')).digest('hex')
}

/** Kingdee reports a failed query as one row holding a result object. */
export function kingdeeFailure(body: unknown): string | null {
  const first = Array.isArray(body) ? (Array.isArray(body[0]) ? body[0][0] : body[0]) : body
  const status = (first as { Result?: { ResponseStatus?: { IsSuccess?: boolean; Errors?: { Message?: string }[] } } } | null)?.Result?.ResponseStatus
  if (status) return status.Errors?.map((error) => text(error.Message)).join('; ') || 'the query failed'
  return Array.isArray(body) ? null : 'the query failed'
}

export async function kingdeeSession(settings: Settings, secret: string, fetcher: Fetch) {
  const base = settings.url.replace(/\/+$/, '')
  const time = String(Math.floor(Date.now() / 1000))
  const login = await call(fetcher, `${base}/${SERVICE}.AuthService.LoginBySign.common.kdsvc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parameters: [settings.account, settings.user, settings.app, time, kingdeeSignature(settings.account, settings.user, settings.app, secret, time), 2052] }),
  })
  const session = login.body as { LoginResultType?: number; KDSVCSessionId?: string } | null
  // 1 is signed in; -5 is signed in with a form to fill in the browser, which the interface does not need.
  if (session?.LoginResultType !== 1 && session?.LoginResultType !== -5) throw new ConnectProblem('auth', 'the system refused the account')
  const headers = {
    'Content-Type': 'application/json',
    Cookie: login.response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; '),
    ...(session.KDSVCSessionId ? { 'kdservice-sessionid': session.KDSVCSessionId } : {}),
  }
  return { service: `${base}/${SERVICE}`, headers }
}

async function readKingdee(settings: Settings, secret: string, fetcher: Fetch): Promise<Reading> {
  const { service, headers } = await kingdeeSession(settings, secret, fetcher)
  const query = async (form: string, keys: string[], filter: string, order: string): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const { body } = await call(fetcher, `${service}.DynamicFormService.ExecuteBillQuery.common.kdsvc`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ data: { FormId: form, FieldKeys: keys.join(','), FilterString: filter, OrderString: order, TopRowCount: 0, StartRow: page * PAGE, Limit: PAGE } }),
      })
      const failure = kingdeeFailure(body)
      if (failure) throw new ConnectProblem('rights', `${form}: ${failure}`)
      const found = body as unknown[][]
      // Answers are bare rows in the order of the keys.
      rows.push(...found.map((row) => Object.fromEntries(keys.map((key, at) => [key, row[at]]))))
      if (found.length < PAGE) return rows
    }
    throw new ConnectProblem('failed', `${form} has too many rows`)
  }

  const open = "FDocumentStatus='C' and FCloseStatus='A' and FMrpCloseStatus='A'"
  const orders = await query('SAL_SaleOrder', ['FBillNo', 'FCustId.FName', 'FMaterialId.FNumber', 'FMaterialId.FName', 'FQty', 'FStockOutQty', 'FDeliveryDate'], open, 'FBillNo ASC')
  const bom = await query(
    'ENG_BOM',
    ['FNumber', 'FMATERIALID.FNumber', 'FMATERIALID.FName', 'FMATERIALIDCHILD.FNumber', 'FMATERIALIDCHILD.FName', 'FBaseNumerator', 'FBaseDenominator', 'FSCRAPRATE', 'FChildBaseUnitID.FName', 'FMATERIALTYPE', 'FDOSAGETYPE', 'FReplaceGroup'],
    "FDocumentStatus='C' and FForbidStatus='A'",
    'FNumber ASC'
  )
  const stock = await query('STK_Inventory', ['FMaterialId.FNumber', 'FMaterialId.FName', 'FBaseUnitId.FName', 'FBaseQty', 'FStockStatusId.FName'], '', 'FMaterialId.FNumber ASC')
  const incoming = await query('PUR_PurchaseOrder', ['FBillNo', 'FSupplierId.FName', 'FMaterialId.FNumber', 'FMaterialId.FName', 'FRemainStockINQty', 'FUnitId.FName', 'FDeliveryDate'], open, 'FBillNo ASC')
  const items = await query('BD_MATERIAL', ['FNumber', 'FName', 'FBaseUnitId.FName', 'FSafeStock'], "FDocumentStatus='C' and FForbidStatus='A'", 'FNumber ASC')

  // Several versions of a parts list can be approved; the highest is in force.
  const newest = new Map<string, string>()
  for (const row of bom) {
    const [parent, version] = [text(row['FMATERIALID.FNumber']), text(row.FNumber)]
    if (version > (newest.get(parent) ?? '')) newest.set(parent, version)
  }
  const current = bom.filter((row) => newest.get(text(row['FMATERIALID.FNumber'])) === text(row.FNumber))
  const parts = new Map<string, BomRow>()
  const skipped = new Set<string>()
  const partKey = (row: Record<string, unknown>) => `${text(row['FMATERIALID.FNumber'])}\n${text(row.FReplaceGroup)}`
  for (const row of current) {
    // 1 is a standard part, 2 one that comes back, 3 a substitute; usage 2 grows with the quantity made.
    if (text(row.FMATERIALTYPE) !== '1') continue
    if (text(row.FDOSAGETYPE) !== '2') {
      skipped.add(text(row['FMATERIALID.FNumber']))
      continue
    }
    parts.set(partKey(row), {
      parent: text(row['FMATERIALID.FNumber']),
      parent_name: text(row['FMATERIALID.FName']),
      child: text(row['FMATERIALIDCHILD.FNumber']),
      name: text(row['FMATERIALIDCHILD.FName']),
      qty: number(row.FBaseNumerator) / (number(row.FBaseDenominator) || 1),
      scrap: number(row.FSCRAPRATE) / 100,
      unit: text(row['FChildBaseUnitID.FName']),
      substitutes: [],
    })
  }
  for (const row of current) if (text(row.FMATERIALTYPE) === '3') parts.get(partKey(row))?.substitutes.push(text(row['FMATERIALIDCHILD.FNumber']))

  return {
    rows: {
      orders: orders.map((row) => ({ id: text(row.FBillNo), customer: text(row['FCustId.FName']), item: text(row['FMaterialId.FNumber']), name: text(row['FMaterialId.FName']), qty: number(row.FQty), done: number(row.FStockOutQty), due: day(row.FDeliveryDate) })),
      bom: [...parts.values()],
      stock: stock.map((row) => {
        const [qty, status] = [number(row.FBaseQty), text(row['FStockStatusId.FName'])]
        const usable = /可用|available/i.test(status)
        const inspecting = /待检|inspect/i.test(status)
        return { item: text(row['FMaterialId.FNumber']), name: text(row['FMaterialId.FName']), unit: text(row['FBaseUnitId.FName']), qty, inspecting: inspecting ? qty : 0, blocked: usable || inspecting ? 0 : qty }
      }),
      incoming: incoming.map((row) => ({ id: text(row.FBillNo), supplier: text(row['FSupplierId.FName']), item: text(row['FMaterialId.FNumber']), name: text(row['FMaterialId.FName']), qty: number(row.FRemainStockINQty), unit: text(row['FUnitId.FName']), due: day(row.FDeliveryDate) })),
      items: items.map((row) => ({ item: text(row.FNumber), name: text(row.FName), unit: text(row['FBaseUnitId.FName']), lead_days: null, safety: number(row.FSafeStock), min_order: 0 })),
    },
    skipped: [...skipped],
  }
}

// ---------------------------------------------------------------------------
// Yonyou U8

export const U8 = 'https://api.yonyouup.com'

export const u8Get = (fetcher: Fetch) => async (path: string, query: Record<string, string>) => {
  const { body } = await call(fetcher, `${U8}/${path}?${new URLSearchParams(query)}`, { method: 'GET' })
  const answer = body as Record<string, unknown> | null
  if (text(answer?.errcode) !== '0') throw new ConnectProblem(path === 'system/token' ? 'auth' : 'rights', `${path}: ${text(answer?.errmsg) || 'the query failed'}`)
  return answer!
}
/** What every call after the token carries. */
export async function u8Access(settings: Settings, secret: string, fetcher: Fetch): Promise<Record<string, string>> {
  // The caller's own ID is the user, the factory's is the account.
  const caller = { from_account: settings.user, app_key: settings.app }
  const signed = (await u8Get(fetcher)('system/token', { ...caller, app_secret: secret })).token as { id?: string } | string | undefined
  const token = typeof signed === 'string' ? signed : text(signed?.id)
  if (!token) throw new ConnectProblem('auth', 'the system gave no token')
  return { ...caller, to_account: settings.account, token, ...(settings.source ? { ds_sequence: settings.source } : {}) }
}

async function readU8(settings: Settings, secret: string, fetcher: Fetch): Promise<Reading> {
  const get = u8Get(fetcher)
  const access = await u8Access(settings, secret, fetcher)

  type Row = Record<string, unknown>
  const list = async (resource: string, query: Record<string, string> = {}): Promise<Row[]> => {
    const rows: Row[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const answer = await get(`api/${resource}/batch_get`, { ...access, ...query, page_index: String(page), rows_per_page: '100' })
      rows.push(...((answer[resource] ?? []) as Row[]))
      if (page >= number(answer.page_count)) return rows
    }
    throw new ConnectProblem('failed', `${resource} has too many rows`)
  }
  const one = async (resource: string, id: string) => (await get(`api/${resource}/get`, { ...access, id }))[resource] as (Row & { entry?: Row[] }) | undefined
  const today = new Date(Date.now() + 7 * 3_600_000)
  // Orders long past their date are closed in practice even where nobody closed them.
  const since = new Date(today.getTime() - 90 * 86_400_000).toISOString().slice(0, 10)
  const now = today.toISOString().slice(0, 10)
  const closed = (row: Row) => /关闭|close/i.test(text(row.state))

  const orders: Rows['orders'] = []
  for (const head of await list('saleorderlist', { dpredatebt_begin: since })) {
    if (closed(head) || number(head.fhstatus) === 2) continue
    const order = await one('saleorder', text(head.code))
    for (const line of order?.entry ?? []) {
      const row = text(line.rowno)
      orders.push({
        id: (order!.entry!.length > 1 && row) ? `${text(head.code)}/${row}` : text(head.code),
        customer: text(head.cusabbname) || text(head.cusname),
        item: text(line.inventorycode),
        name: text(line.inventoryname),
        qty: number(line.quantity),
        done: 0,
        due: day(order!.dpredatebt) || day(head.dpredatebt),
        ...(number(head.fhstatus) === 1 ? { partial: true } : {}),
      })
    }
  }

  const received = new Map((await list('purchaseorderlist2')).map((row) => [`${text(row.code)}\n${text(row.inventorycode)}`, text(row.receivestate)]))
  const incoming: Rows['incoming'] = []
  for (const head of await list('purchaseorderlist')) {
    if (closed(head)) continue
    const states = [...received].filter(([key]) => key.startsWith(`${text(head.code)}\n`)).map(([, state]) => state)
    if (states.length > 0 && states.every((state) => /完成/.test(state))) continue
    const order = await one('purchaseorder', text(head.code))
    for (const line of order?.entry ?? []) {
      const state = received.get(`${text(head.code)}\n${text(line.inventorycode)}`) ?? ''
      if (/完成/.test(state)) continue
      const row = text(line.rowno)
      incoming.push({
        id: (order!.entry!.length > 1 && row) ? `${text(head.code)}/${row}` : text(head.code),
        supplier: text(head.vendorabbname) || text(head.vendorname),
        item: text(line.inventorycode),
        name: text(line.inventoryname),
        qty: number(line.quantity),
        unit: text(line.unitname),
        due: day(line.arrivedate),
        ...(/部分/.test(state) ? { partial: true } : {}),
      })
    }
  }

  const skipped = new Set<string>()
  const newest = new Map<string, Row>()
  // cinvstd is marked as required in the documentation; empty means every specification.
  for (const head of await list('bom', { cinvstd: '', bomtype: '1', status: '3' })) {
    if (day(head.versioneffdate) > now || (day(head.versionenddate) && day(head.versionenddate) < now)) continue
    const parent = text(head.cinvcode)
    if (number(head.version) >= number(newest.get(parent)?.version ?? -1)) newest.set(parent, head)
  }
  const bom = [...newest.values()].flatMap((head) =>
    ((head.entry ?? []) as Row[]).flatMap((line): BomRow[] => {
      if (day(line.effbegdate) > now || (day(line.effenddate) && day(line.effenddate) < now) || (text(line.producttype) || '1') !== '1') return []
      if (text(line.fvflag) === '0') {
        skipped.add(text(head.cinvcode))
        return []
      }
      return [
        {
          parent: text(head.cinvcode),
          parent_name: text(head.cinvname),
          child: text(line.cinvcode),
          name: text(line.cinvname),
          qty: number(line.baseqtyn) / (number(line.baseqtyd) || 1),
          scrap: (1 + number(line.compscrap) / 100) * (1 + number(head.parentscrap) / 100) - 1,
          unit: '',
          substitutes: [],
        },
      ]
    })
  )
  const stock = (await list('currentstock')).map((row) => ({ item: text(row.invcode), name: text(row.invname), unit: '', qty: number(row.qty), inspecting: 0, blocked: number(row.stopqty) + number(row.disableqty) }))
  const items = (await list('inventory')).filter((row) => !day(row.end_date) || day(row.end_date) >= now).map((row) => ({ item: text(row.code), name: text(row.name), unit: text(row.ccomunitname), lead_days: null, safety: 0, min_order: 0 }))
  return { rows: { orders, bom, stock, incoming, items }, skipped: [...skipped] }
}

const READERS: Record<Vendor, (settings: Settings, secret: string, fetcher: Fetch) => Promise<Reading>> = { kingdee: readKingdee, u8: readU8, sap_b1: readSapB1, odoo: readOdoo, misa: readMisa }

/** Reads everything the plan needs from one system. */
export async function readSystem(vendor: Vendor, settings: Settings, secret: string, fetcher: Fetch = fetch): Promise<Reading> {
  const reading = await READERS[vendor](settings, secret, fetcher)
  // A line without a date or an item cannot be planned, and one with nothing left to do does not need to be.
  if (reading.rows.orders) reading.rows.orders = reading.rows.orders.filter((row) => row.item && row.due && row.qty > row.done)
  if (reading.rows.incoming) reading.rows.incoming = reading.rows.incoming.filter((row) => row.item && row.due && row.qty > 0)
  return reading
}
export const SYSTEM_KINDS: Kind[] = ['orders', 'bom', 'stock', 'incoming', 'items']
