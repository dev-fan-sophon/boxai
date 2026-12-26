import { addWorkdays, isWorkday } from '../workdays.ts'
import type { WorkCalendar } from '../workdays.ts'
import { kingdeeSignature } from './connectors.ts'
import type { Fetch, Settings } from './connectors.ts'
import type { Arrival } from './factory.ts'

/**
 * A made-up lamp and fan factory behind both vendors' interfaces, for trying
 * the production desk without an ERP. It answers in the shape the vendors
 * document, so the same connectors read it. Its dates move with today.
 */

export const DEMO_SECRET = 'demo-secret'
export const DEMO_SETTINGS: Settings = { url: 'https://demo.invalid/K3Cloud', account: 'DEMO', user: 'ebox', app: 'demo-app', source: '' }
/** The systems the sample factory can stand in for. */
export const DEMO_VENDORS = ['kingdee', 'u8'] as const
export type DemoVendor = (typeof DEMO_VENDORS)[number]
/** What neither system says: line, item, and pieces a day. */
export const DEMO_CAPACITY = [
  { line: 'A', item: 'L100', per_day: 800 },
  { line: 'B', item: 'F200', per_day: 500 },
]

const PARTS: Record<string, [name: string, stock: number]> = {
  'P-BASE': ['灯座', 6000],
  'P-LED': ['LED 板', 2800],
  'P-PSU': ['电源', 9000],
  'P-BOXL': ['台灯彩盒', 6000],
  'P-MOTOR': ['电机', 1500],
  'P-BLADE': ['扇叶', 3000],
  'P-BOXF': ['风扇彩盒', 2500],
}
const PRODUCTS: Record<string, [name: string, parts: string[]]> = {
  L100: ['台灯', ['P-BASE', 'P-LED', 'P-PSU', 'P-BOXL']],
  F200: ['风扇', ['P-MOTOR', 'P-BLADE', 'P-PSU', 'P-BOXF']],
}
const ORDERS: [id: string, customer: string, item: string, qty: number, workday: number][] = [
  ['SO-1201', '明发', 'L100', 2000, 4],
  ['SO-1202', '樱花', 'L100', 2400, 5],
  ['SO-1203', '河内零售', 'F200', 1500, 5],
  ['SO-1204', '北欧', 'F200', 1000, 8],
]
const PURCHASES: [id: string, supplier: string, item: string, qty: number, workday: number][] = [
  ['PO-3301', '光大电子', 'P-LED', 2000, 1],
  ['PO-3302', '海防电机', 'P-MOTOR', 1200, 7],
]

/** What the sample factory's MES counted on the last working day: each piece passes three processes. */
const MADE: [item: string, order: string, line: string, counts: Record<string, number>][] = [
  ['L100', 'SO-1201', 'A', { 贴片: 440, 组装: 400, 包装: 380 }],
  ['F200', 'SO-1203', 'B', { 组装: 310, 包装: 300 }],
]

const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } })

export function demoErp(vendor: DemoVendor, calendar: WorkCalendar): Fetch {
  // Counted from the first working day on or after today, like the plan itself.
  const first = Date.parse(`${addWorkdays(calendar, Date.now() - 86_400_000, 1)}T05:00:00Z`)
  const on = (workday: number) => addWorkdays(calendar, first, workday)
  return async (url, init) => (vendor === 'kingdee' ? kingdee(url, init, on) : u8(new URL(url), on))
}

function kingdee(url: string, init: RequestInit | undefined, on: (workday: number) => string): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { parameters?: string[]; data?: { FormId: string; FieldKeys: string; StartRow: number; Limit: number } }
  if (url.endsWith('AuthService.LoginBySign.common.kdsvc')) {
    const [account = '', user = '', app = '', time = '', sign] = body.parameters ?? []
    const known = sign === kingdeeSignature(account, user, app, DEMO_SECRET, String(time))
    return json({ LoginResultType: known ? 1 : 0, KDSVCSessionId: known ? 'demo-session' : null }, known ? { 'Set-Cookie': 'kdservice-sessionid=demo-session; path=/' } : {})
  }
  if (url.endsWith('DynamicFormService.Save.common.kdsvc')) return json({ Result: { ResponseStatus: { IsSuccess: true, Errors: [], SuccessEntitys: [{ Id: 1, Number: 'CGSQ-SAMPLE' }] } } })
  if (!new Headers(init?.headers).get('cookie')?.includes('demo-session')) return json([[{ Result: { ResponseStatus: { IsSuccess: false, Errors: [{ Message: '会话信息已丢失，请重新登录' }] } } }]])
  const time = (date: string) => `${date}T00:00:00`
  const forms: Record<string, Record<string, unknown>[]> = {
    SAL_SaleOrder: ORDERS.map(([id, customer, item, qty, due]) => ({ FBillNo: id, 'FCustId.FName': customer, 'FMaterialId.FNumber': item, 'FMaterialId.FName': PRODUCTS[item]![0], FQty: qty, FStockOutQty: 0, FDeliveryDate: time(on(due)) })),
    PUR_PurchaseOrder: PURCHASES.map(([id, supplier, item, qty, due]) => ({ FBillNo: id, 'FSupplierId.FName': supplier, 'FMaterialId.FNumber': item, 'FMaterialId.FName': PARTS[item]![0], FRemainStockINQty: qty, 'FUnitId.FName': '个', FDeliveryDate: time(on(due)) })),
    ENG_BOM: Object.entries(PRODUCTS).flatMap(([item, [name, parts]]) =>
      parts.map((part, at) => ({ FNumber: `${item}_V1.0`, 'FMATERIALID.FNumber': item, 'FMATERIALID.FName': name, 'FMATERIALIDCHILD.FNumber': part, 'FMATERIALIDCHILD.FName': PARTS[part]![0], FBaseNumerator: 1, FBaseDenominator: 1, FSCRAPRATE: 0, 'FChildBaseUnitID.FName': '个', FMATERIALTYPE: '1', FDOSAGETYPE: '2', FReplaceGroup: at + 1 }))
    ),
    STK_Inventory: Object.entries(PARTS).map(([item, [name, qty]]) => ({ 'FMaterialId.FNumber': item, 'FMaterialId.FName': name, 'FBaseUnitId.FName': '个', FBaseQty: qty, 'FStockStatusId.FName': '可用' })),
    BD_MATERIAL: [...Object.entries(PRODUCTS), ...Object.entries(PARTS)].map(([item, [name]]) => ({ FNumber: item, FName: name, 'FBaseUnitId.FName': '个', FSafeStock: 0 })),
  }
  const { FormId = '', FieldKeys = '', StartRow = 0, Limit = 0 } = body.data ?? {}
  return json((forms[FormId] ?? []).slice(StartRow, StartRow + Limit).map((row) => FieldKeys.split(',').map((key) => row[key] ?? null)))
}

function u8(url: URL, on: (workday: number) => string): Response {
  const query = url.searchParams
  const path = url.pathname.slice(1)
  if (path === 'system/token') return query.get('app_secret') === DEMO_SECRET ? json({ errcode: '0', errmsg: '', token: { appKey: query.get('app_key'), expiresIn: 7200, id: 'demo-token' } }) : json({ errcode: '20002', errmsg: 'app_secret错误' })
  if (query.get('token') !== 'demo-token') return json({ errcode: '20003', errmsg: 'token无效' })
  const [, resource = '', action = ''] = path.split('/')
  if (action === 'add') return json({ errcode: '0', errmsg: '', id: 'PR-SAMPLE' })
  const id = query.get('id')
  if (action === 'get') {
    const sale = ORDERS.find((order) => order[0] === id)
    if (resource === 'saleorder' && sale) return json({ errcode: '0', errmsg: '', saleorder: { code: sale[0], dpredatebt: on(sale[4]), entry: [{ inventorycode: sale[2], inventoryname: PRODUCTS[sale[2]]![0], unitname: '个', quantity: `${sale[3]}.0000`, rowno: '1' }] } })
    const bought = PURCHASES.find((order) => order[0] === id)
    if (resource === 'purchaseorder' && bought) return json({ errcode: '0', errmsg: '', purchaseorder: { code: bought[0], entry: [{ inventorycode: bought[2], inventoryname: PARTS[bought[2]]![0], unitname: '个', quantity: `${bought[3]}.0000000000`, arrivedate: on(bought[4]), rowno: '1' }] } })
    return json({ errcode: '30002', errmsg: '单据不存在' })
  }
  const lists: Record<string, unknown[]> = {
    saleorderlist: ORDERS.map(([code, customer, , , due]) => ({ code, cusabbname: customer, cusname: customer, state: 'Opening', dpredatebt: on(due), fhstatus: 0 })),
    purchaseorderlist: PURCHASES.map(([code, supplier]) => ({ code, vendorabbname: supplier, vendorname: supplier, state: '审核' })),
    purchaseorderlist2: PURCHASES.map(([code, supplier, item]) => ({ code, vendorabbname: supplier, inventorycode: item, state: '审核', arrivestate: '未到货', receivestate: '未入库' })),
    bom: Object.entries(PRODUCTS).map(([item, [name, parts]]) => ({
      cinvcode: item,
      cinvname: name,
      version: '10',
      versioneffdate: '2000-01-0100:00:00.0',
      versionenddate: '2099-12-3100:00:00.0',
      parentscrap: '0.000',
      status: '3',
      entry: parts.map((part) => ({ cinvcode: part, cinvname: PARTS[part]![0], baseqtyn: '1.000000', baseqtyd: '1.000000', compscrap: '0.000', fvflag: '1', producttype: '1', effbegdate: '2000-01-0100:00:00.0', effenddate: '2099-12-3100:00:00.0' })),
    })),
    currentstock: Object.entries(PARTS).map(([item, [name, qty]]) => ({ whcode: '01', whname: '原材料仓', invcode: item, invname: name, qty: `${qty}.000000`, stopqty: '0.000000', inqty: '0.000000', disableqty: '0.000000', availqty: `${qty}.000000` })),
    inventory: [...Object.entries(PRODUCTS), ...Object.entries(PARTS)].map(([code, [name]]) => ({ code, name, ccomunitname: '个', end_date: null })),
  }
  const rows = lists[resource]
  if (!rows) return json({ errcode: '30001', errmsg: '接口不存在' })
  return json({ errcode: '0', errmsg: '', page_index: query.get('page_index') ?? '1', rows_per_page: '100', row_count: String(rows.length), page_count: '1', [resource]: rows })
}

/** Earlier deliveries: the board maker was two working days late three times out of four, the motor maker never. */
export function demoArrivals(calendar: WorkCalendar): Arrival[] {
  const ago = (days: number) => Date.now() - days * 86_400_000
  return [
    { id: 'PO-3110', supplier: '光大电子', item: 'P-LED', days: 75, late: 2 },
    { id: 'PO-3154', supplier: '光大电子', item: 'P-LED', days: 54, late: 0 },
    { id: 'PO-3207', supplier: '光大电子', item: 'P-LED', days: 33, late: 2 },
    { id: 'PO-3262', supplier: '光大电子', item: 'P-LED', days: 14, late: 3 },
    { id: 'PO-3121', supplier: '海防电机', item: 'P-MOTOR', days: 68, late: 0 },
    { id: 'PO-3188', supplier: '海防电机', item: 'P-MOTOR', days: 40, late: 0 },
    { id: 'PO-3249', supplier: '海防电机', item: 'P-MOTOR', days: 18, late: 0 },
  ].map(({ id, supplier, item, days, late }) => {
    const promised = addWorkdays(calendar, ago(days), 1)
    return { id, supplier, item, promised, gone_on: late > 0 ? addWorkdays(calendar, Date.parse(`${promised}T05:00:00Z`), late) : promised }
  })
}

/** The same factory behind Blacklake's interface. */
export function demoMes(calendar: WorkCalendar): Fetch {
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  const local = (time: number) => new Date(time + 7 * 3_600_000).toISOString().slice(0, 10)
  let time = Date.now() - 86_400_000
  while (!isWorkday(calendar, local(time), holidays)) time -= 86_400_000
  const at = Date.parse(`${local(time)}T16:30:00+07:00`)
  return async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { appSecret?: string; reportTimeFrom?: number; reportTimeTo?: number }
    if (url.endsWith('_refreshToken')) return body.appSecret === DEMO_SECRET ? json({ code: 200, data: { token: 'demo-token' } }) : json({ code: 401, message: 'appSecret 错误' })
    if (new Headers(init?.headers).get('access_token') !== 'demo-token') return json({ code: 401, message: 'token 无效' })
    const list = at >= body.reportTimeFrom! && at < body.reportTimeTo!
      ? MADE.flatMap(([item, order, line, counts]) => Object.entries(counts).map(([process, amount]) => ({ reportTime: at, mainMaterialCode: item, mainMaterialName: PRODUCTS[item]![0], workOrderCode: `WO-${order.slice(3)}`, salesOrderCode: [order], processName: process, equipments: [{ name: line }], reportBaseAmount: { amount } })))
      : []
    return json({ code: 200, data: { list, total: list.length } })
  }
}
