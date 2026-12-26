import { BoxProblem } from '../box.ts'
import { connectionSecret, deskConnections } from '../connections.ts'
import type { Connection } from '../connections.ts'
import type { GatewayUser } from '../gateway.ts'
import type { Space } from '../spaces.ts'
import { workCalendar } from '../workdays.ts'
import { sapSession } from './connectors-vietnam.ts'
import { call, ConnectProblem, kingdeeFailure, kingdeeSession, text, U8, u8Access } from './connectors.ts'
import type { Fetch, Settings, Vendor } from './connectors.ts'
import { DEMO_SECRET, DEMO_SETTINGS, DEMO_VENDORS, demoErp } from './demo-erp.ts'
import { rights } from './desk.ts'
import { factoryOf, planOf, store, today } from './factory.ts'
import { wayTo } from './onsite.ts'

/**
 * The one thing Ebox writes into a factory's ERP: a purchase request, left
 * there as a draft for the buyer. An admin has to allow it for the connection,
 * and a planner confirms each one. When no answer comes back nobody knows
 * whether it was made, so it is never sent again by itself: a person looks.
 */

export const WRITERS = ['kingdee', 'u8', 'sap_b1'] as const
type Writer = (typeof WRITERS)[number]
export const canWriteTo = (system: string): system is Writer => WRITERS.some((item) => item === system)

export type RequestLine = { item: string; name: string; qty: number; needed_on: string }
export type PurchaseRequest = { id: string; vendor: Vendor; lines: RequestLine[]; state: 'sending' | 'done' | 'failed' | 'unknown'; number: string; error: string; by_name: string; at: number }

/** Its number in the ERP. */
async function send(vendor: Writer, settings: Settings, secret: string, org: string, id: string, lines: RequestLine[], fetcher: Fetch): Promise<string> {
  const post = async (url: string, headers: Record<string, string>, body: unknown) => (await call(fetcher, url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })).body as Record<string, any> | null
  if (vendor === 'kingdee') {
    const { service, headers } = await kingdeeSession(settings, secret, fetcher)
    const answer = await post(`${service}.DynamicFormService.Save.common.kdsvc`, headers, {
      formid: 'PUR_Requisition',
      data: {
        IsAutoSubmitAndAudit: false,
        IsVerifyBaseDataField: true,
        Model: {
          FID: 0,
          FBillTypeID: { FNumber: 'CGSQD01_SYS' },
          FRequestType: 'Material',
          FApplicationDate: today(),
          FApplicationOrgId: { FNumber: org },
          FNote: `Ebox ${id}`,
          FEntity: lines.map((line) => ({ FMaterialId: { FNumber: line.item }, FReqQty: line.qty, FArrivalDate: line.needed_on, FPurchaseOrgId: { FNumber: org } })),
        },
      },
    })
    const status = answer?.Result?.ResponseStatus
    if (status?.IsSuccess !== true) throw new ConnectProblem('rights', kingdeeFailure(answer) ?? 'the request was refused')
    return text(status.SuccessEntitys?.[0]?.Number)
  }
  if (vendor === 'u8') {
    const access = await u8Access(settings, secret, fetcher)
    // The same biz_id twice is one request there.
    const answer = await post(`${U8}/api/purchaserequisition/add?${new URLSearchParams({ ...access, biz_id: id, sync: '1' })}`, {}, { purchaserequisition: { date: today(), entry: lines.map((line) => ({ inventorycode: line.item, quantity: line.qty, requiredate: line.needed_on })) } })
    if (text(answer?.errcode) !== '0') throw new ConnectProblem('rights', text(answer?.errmsg) || 'the request was refused')
    return text(answer?.id)
  }
  const { base, cookie } = await sapSession(settings, secret, fetcher)
  const answer = await post(`${base}PurchaseRequests`, { Cookie: cookie }, {
    // Spelled so in SAP's own interface.
    RequriedDate: lines.map((line) => line.needed_on).sort()[0],
    Comments: `Ebox ${id}`,
    DocumentLines: lines.map((line) => ({ ItemCode: line.item, Quantity: line.qty, RequiredDate: line.needed_on })),
  })
  return text(answer?.DocNum)
}

const writable = (spaceId: string): (Connection & { system: Writer }) | undefined =>
  deskConnections(spaceId).find((item): item is Connection & { system: Writer } => canWriteTo(item.system) && item.state === 'active' && (item.demo || item.writes !== null))

const read = (row: Record<string, unknown>) => ({ ...row, lines: JSON.parse(String(row.lines)) }) as PurchaseRequest
/** What was asked for lately, and whether this desk can ask. */
export function purchaseRequests(spaceId: string): { can: boolean; requests: PurchaseRequest[] } {
  const rows = store().prepare('SELECT id, vendor, lines, state, number, error, by_name, at FROM pmc_requests WHERE space_id = ? AND at > ? ORDER BY at DESC LIMIT 50').all(spaceId, Date.now() - 45 * 86_400_000) as Record<string, unknown>[]
  // One left in the middle by a restart is as unknown as one without an answer.
  return { can: writable(spaceId) !== undefined, requests: rows.map(read).map((row) => (row.state === 'sending' && Date.now() - row.at > 5 * 60_000 ? { ...row, state: 'unknown' } : row)) }
}

export async function requestPurchase(user: GatewayUser, space: Space, raw: unknown, fetcher?: Fetch): Promise<PurchaseRequest> {
  if (!rights(user, space).plan) throw new BoxProblem('only a planner decides this', 403)
  const erp = writable(space.id)
  if (!erp) throw new BoxProblem('writing to the ERP is not switched on for this desk', 409)
  const factory = factoryOf(space)
  const { plan } = planOf(factory)
  if (!plan || factory.stale) throw new BoxProblem('the plan has changed; look at the choices again', 409)
  const source = `${erp.demo ? 'demo' : 'system'}:${erp.system}`
  // Item codes and units are this ERP's only when the lists came from it.
  if (factory.lists.bom?.source !== source || factory.lists.stock?.source !== source) throw new BoxProblem('the parts lists did not come from this ERP, so its item codes are not certain', 409)
  const asked = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
  if (asked.length === 0 || asked.length > 100) throw new BoxProblem('choose what to buy')
  const lines = asked.map((line): RequestLine => {
    const [item, qty, needed] = [String(line?.item ?? ''), Number(line?.qty), String(line?.needed_on ?? '')]
    const part = plan.materials.find((material) => material.item === item && material.order > 0)
    if (!part) throw new BoxProblem('the plan has changed; look at the choices again', 409)
    if (!Number.isFinite(qty) || qty <= 0 || qty > part.order * 10) throw new BoxProblem('enter a number above zero')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(needed) || Number.isNaN(Date.parse(needed)) || needed < today()) throw new BoxProblem('a date is YYYY-MM-DD and not in the past')
    return { item, name: factory.name(item), qty, needed_on: needed }
  })
  if (new Set(lines.map((line) => line.item)).size !== lines.length) throw new BoxProblem('choose what to buy')
  const waiting = purchaseRequests(space.id).requests.find((request) => (request.state === 'unknown' || request.state === 'sending') && request.lines.some((line) => lines.some((other) => other.item === line.item)))
  if (waiting) throw new BoxProblem('an earlier request for the same part has no answer yet; look in the ERP first', 409)

  const id = crypto.randomUUID()
  const at = Date.now()
  store().prepare("INSERT INTO pmc_requests (id, space_id, connection_id, vendor, lines, state, number, error, by_name, at) VALUES (?, ?, ?, ?, ?, 'sending', '', '', ?, ?)").run(id, space.id, erp.id, erp.system, JSON.stringify(lines), user.username, at)
  let result: Pick<PurchaseRequest, 'state' | 'number' | 'error'>
  try {
    const settings = erp.demo ? DEMO_SETTINGS : (erp.settings as Settings)
    const sample = DEMO_VENDORS.find((vendor) => vendor === erp.system)
    const number = await send(erp.system, settings, erp.demo ? DEMO_SECRET : connectionSecret(erp.id), erp.writes?.org ?? '', id, lines, erp.demo && sample ? demoErp(sample, workCalendar(space.workspace_id)) : (fetcher ?? (await wayTo(settings))))
    result = { state: 'done', number, error: '' }
  } catch (error) {
    if (!(error instanceof ConnectProblem)) console.error('ebox purchase request failed:', error)
    // Refused is certain; anything else may have arrived.
    const refused = error instanceof ConnectProblem && ['auth', 'rights', 'address', 'computer', 'permission', 'certificate', 'update'].includes(error.code)
    result = { state: refused ? 'failed' : 'unknown', number: '', error: error instanceof ConnectProblem ? error.message.slice(0, 500) : '' }
  }
  store().prepare('UPDATE pmc_requests SET state = ?, number = ?, error = ? WHERE id = ?').run(result.state, result.number, result.error, id)
  return { id, vendor: erp.system, lines, by_name: user.username, at, ...result }
}

/** Someone looked in the ERP for a request that had no answer. */
export function settleRequest(user: GatewayUser, space: Space, id: string, found: unknown): void {
  if (!rights(user, space).plan) throw new BoxProblem('only a planner decides this', 403)
  if (typeof found !== 'boolean') throw new BoxProblem('say whether it is there')
  const request = purchaseRequests(space.id).requests.find((item) => item.id === id)
  if (request?.state !== 'unknown') throw new BoxProblem('this is already settled', 409)
  store().prepare('UPDATE pmc_requests SET state = ? WHERE id = ? AND space_id = ?').run(found ? 'done' : 'failed', id, space.id)
}
