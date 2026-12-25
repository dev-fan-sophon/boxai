import { request } from './api'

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
  parts: PartUse[]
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
export type MoveKind = 'supplier' | 'customer' | 'overtime' | 'rush'
export type Choice = { kind: MoveKind; target: string; party: string; was: string; wanted: string; item: string; name: string; recommended: boolean; result: Outcome; past: { agreed: number; asked: number } }
export type Advice = { order: string; late: number; waits_for: string[]; options: Choice[] }
export type Move = { id: string; kind: MoveKind; target: string; party: string; was: string; wanted: string; helps: string; letter: string; state: 'asked' | 'agreed' | 'refused' | 'cancelled'; by_name: string; asked_at: number }
export type ShopReason = 'material' | 'machine' | 'people' | 'defects'
export type ShopReport = { id: string; line: string; order_id: string; date: string; qty: number; reason: ShopReason | null; made_at: number }
export type LineWork = { date: string; line: string; order_id: string; customer: string; item: string; name: string; qty: number }
export type Vendor = 'kingdee' | 'u8'
export type Connection = {
  vendor: Vendor
  demo: boolean
  by_name: string
  connected_at: number
  last_sync: number | null
  last_error: 'auth' | 'address' | 'connect' | 'rights' | 'failed' | null
  settings?: Record<'url' | 'account' | 'user' | 'app' | 'source', string>
}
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
  today: { date: string; work: (LineWork & { report: ShopReport | null })[] }
  connection: Connection | null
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
  connect: (spaceId: string, input: Record<string, unknown>) => request<ProductionView>(at(spaceId, '/connection'), post(input)),
  sync: (spaceId: string) => request<ProductionView>(at(spaceId, '/connection/sync'), post({})),
  disconnect: (spaceId: string) => request<ProductionView>(at(spaceId, '/connection'), { method: 'DELETE' }),
  tryRush: (spaceId: string, input: RushInput) => request<RushTrial>(at(spaceId, '/rush'), post(input)),
  takeRush: (spaceId: string, input: RushInput & { turn: 'first' | 'last' }) => request<ProductionView>(at(spaceId, '/rush'), post(input)),
  rule: (spaceId: string, on: boolean) => request<ProductionView>(at(spaceId, '/rule'), post({ on })),
  letter: (spaceId: string, input: { order: string; kind: MoveKind; target: string; lang: string }) => request<{ letter: string }>(at(spaceId, '/letter'), post(input)),
  choose: (spaceId: string, input: { order: string; kind: MoveKind; target: string; letter?: string }) => request<ProductionView>(at(spaceId, '/moves'), post(input)),
  settle: (spaceId: string, id: string, state: 'agreed' | 'refused' | 'cancelled') => request<ProductionView>(at(spaceId, `/moves/${id}`), post({ state })),
  publish: (spaceId: string) => request<ProductionView>(at(spaceId, '/publish'), post({})),
  report: (spaceId: string, input: Omit<ShopReport, 'reason'> & { reason: ShopReason | null }) => request<ProductionView>(at(spaceId, '/reports'), post(input)),
}
