import { request } from './api'
import type { ErpSystem, MesSystem, SystemError } from './api-connections'

/** Clients for the production desk: its plan, the lists behind it, the choices, and the lines' reports. */

export type ListKind = 'orders' | 'bom' | 'stock' | 'incoming' | 'capacity' | 'items'
export type ProductionList = {
  kind: ListKind
  count: number
  /** "system:<vendor>", "demo:<vendor>", or a file's path. */
  source: string
  by_name: string
  taken_at: number
  notes: { left_out?: string[]; unreadable?: { row: number; column: string; text: string }[]; skipped?: string[] }
}
export type ProductionQuestion = { key: string; item: string; name: string; blocking: boolean } & (
  | { kind: 'unit'; unit: string; base: string; qty: number }
  | { kind: 'arrived'; qty: number; supplier: string; due: string }
  | { kind: 'left_in'; qty: number; supplier: string }
  | { kind: 'left_out'; qty: number; customer: string }
  | { kind: 'rate'; lines: string[] }
  | { kind: 'lead' }
  | { kind: 'bom'; loop: boolean }
  | { kind: 'process'; processes: { name: string; qty: number }[] }
)
export type PartUse = { item: string; name: string; need: number; stock: number; coming: number; make: number; buy: number; usable_on: string | null }
export type PlannedOrder = {
  id: string
  customer: string
  item: string
  name: string
  qty: number
  done: number
  due: string
  line: string | null
  from_stock: number
  start: string | null
  finish: string | null
  late: number
  waits_for: string[]
  /** The ones to look at first; `part_count` is all of them. */
  parts: PartUse[]
  part_count: number
  gaps: { kind: string; item: string }[]
  uncertain: boolean
}
export type Material = { item: string; name: string; need: number; stock: number; coming: number; short: number; order: number; needed_on: string | null; substitutes: { item: string; name: string; free: number }[] }
/** `late` is null for an order that would lose its date. */
export type Outcome = {
  finish: string | null
  late: number
  delayed: { id: string; customer: string; late: number | null }[]
  buy: { item: string; name: string; more: number }[]
}
export type MoveKind = 'supplier' | 'customer' | 'overtime' | 'rush' | 'split' | 'substitute' | 'sequence'
export type Choice = { kind: MoveKind; target: string; party: string; was: string; wanted: string; item: string; name: string; /** For a split, how many go out on the promised date. */ qty: number | null; /** For another part, what it is called. */ wanted_name?: string; recommended: boolean; result: Outcome; past: { agreed: number; asked: number } }
export type Advice = { order: string; late: number; waits_for: string[]; options: Choice[] }
export type Move = { id: string; kind: MoveKind; target: string; party: string; was: string; wanted: string; helps: string; letter: string; qty: number | null; state: 'asked' | 'agreed' | 'refused' | 'cancelled'; by_name: string; asked_at: number }
export type ShopReason = 'material' | 'machine' | 'people' | 'defects'
export type ShopReport = { id: string; line: string; order_id: string; date: string; qty: number; reason: ShopReason | null; made_at: number }
export type LineWork = { date: string; line: string; order_id: string; customer: string; item: string; name: string; qty: number }
/** An ERP or a MES as the desk shows it; its settings stay in the connection center. */
export type Connection = {
  id: string
  vendor: ErpSystem | MesSystem
  name: string
  demo: boolean
  state: 'active' | 'paused'
  by_name: string
  connected_at: number
  last_sync: number | null
  last_error: SystemError | null
}
/** A supplier late at least every other time, and the orders that would suffer if it happens again. */
export type Risk = { supplier: string; came: number; late: number; usual: number; lots: { id: string; item: string; name: string; due: string }[]; hits: { id: string; customer: string; late: number | null }[] }
export type Stops = {
  days: number
  lost: number
  before: number
  reasons: { reason: ShopReason; lost: number; times: number }[]
  repeats: { line: string; reason: ShopReason; lost: number; times: number; items: string[] }[]
}
export type SequenceTrial = {
  ids: string[]
  late_before: number
  late_after: number
  days_before: number
  days_after: number
  moved: { id: string; customer: string; item: string; was: string | null; finish: string | null; late: number }[]
  delayed: { id: string; customer: string; late: number | null }[]
}
export type RequestLine = { item: string; qty: number; needed_on: string }
export type PurchaseRequest = { id: string; vendor: ErpSystem; lines: (RequestLine & { name: string })[]; state: 'sending' | 'done' | 'failed' | 'unknown'; number: string; error: string; by_name: string; at: number }
export type ProductionView = {
  rights: { manage: boolean; direct: boolean; plan: boolean; report: boolean }
  lists: ProductionList[]
  missing: ListKind[]
  questions: ProductionQuestion[]
  question_count: number
  stale: boolean
  rule: 'yes' | 'no' | null
  products: { item: string; name: string }[]
  plan: { workdays: string[]; order_count: number; late_count: number; orders: PlannedOrder[]; materials: Material[]; enough: number } | null
  advice: Advice[]
  waiting: Move[]
  settled: Move[]
  next: { dates: string[]; work: LineWork[]; changed: boolean; published: boolean } | null
  release: { at: number; by_name: string; dates: string[] } | null
  today: { date: string; work: (LineWork & { report: ShopReport | null; /** What the MES counted. */ counted: number | null })[] }
  connection: Connection | null
  mes: Connection | null
  can_connect: boolean
  purchase: { can: boolean; requests: PurchaseRequest[] }
  risks: Risk[]
  stops: Stops
  can_reorder: boolean
}
export type RushInput = { item: string; qty: number; wanted: string; customer: string }
export type RushTrial = { wanted: string; options: (Outcome & { unknown: { item: string; name: string }[]; turn: 'first' | 'last'; recommended: boolean })[]; rule: boolean }

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })
const at = (spaceId: string, path = '') => `/spaces/${spaceId}/production${path}`

/** Every change answers with the page as it is afterwards. */
export const productionApi = {
  get: (spaceId: string) => request<ProductionView>(at(spaceId)),
  importLists: (spaceId: string, fileId: string) => request<ProductionView>(at(spaceId, '/lists'), post({ file_id: fileId })),
  answer: (spaceId: string, key: string, value: unknown) => request<ProductionView>(at(spaceId, '/answers'), post({ key, value })),
  sample: (spaceId: string, vendor: 'kingdee' | 'u8' | 'blacklake') => request<ProductionView>(at(spaceId, '/connection'), post({ vendor })),
  sync: (spaceId: string) => request<ProductionView>(at(spaceId, '/connection/sync'), post({})),
  leave: (spaceId: string, family: 'erp' | 'mes') => request<ProductionView>(at(spaceId, `/connection/${family}`), { method: 'DELETE' }),
  findSequence: (spaceId: string) => request<{ trial: SequenceTrial | null }>(at(spaceId, '/sequence'), post({})),
  takeSequence: (spaceId: string, ids: string[]) => request<ProductionView>(at(spaceId, '/sequence'), post({ ids })),
  purchase: (spaceId: string, lines: RequestLine[]) => request<ProductionView>(at(spaceId, '/purchase'), post({ lines })),
  foundPurchase: (spaceId: string, id: string, found: boolean) => request<ProductionView>(at(spaceId, `/purchase/${id}`), post({ found })),
  tryRush: (spaceId: string, input: RushInput) => request<RushTrial>(at(spaceId, '/rush'), post(input)),
  takeRush: (spaceId: string, input: RushInput & { turn: 'first' | 'last' }) => request<ProductionView>(at(spaceId, '/rush'), post(input)),
  rule: (spaceId: string, on: boolean) => request<ProductionView>(at(spaceId, '/rule'), post({ on })),
  letter: (spaceId: string, input: { order: string; kind: MoveKind; target: string; lang: string }) => request<{ letter: string }>(at(spaceId, '/letter'), post(input)),
  choose: (spaceId: string, input: { order: string; kind: MoveKind; target: string; wanted?: string; letter?: string }) => request<ProductionView>(at(spaceId, '/moves'), post(input)),
  settle: (spaceId: string, id: string, state: 'agreed' | 'refused' | 'cancelled') => request<ProductionView>(at(spaceId, `/moves/${id}`), post({ state })),
  publish: (spaceId: string) => request<ProductionView>(at(spaceId, '/publish'), post({})),
  report: (spaceId: string, input: Omit<ShopReport, 'reason'> & { reason: ShopReason | null }) => request<ProductionView>(at(spaceId, '/reports'), post(input)),
}
