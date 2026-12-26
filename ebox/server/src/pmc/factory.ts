import { createHash } from 'node:crypto'

import { BoxProblem } from '../box.ts'
import { headerKey } from '../payslips.ts'
import { db } from '../store.ts'
import { addWorkdays, isWorkday, workCalendar } from '../workdays.ts'
import type { WorkCalendar } from '../workdays.ts'
import { finishedOutput } from './output.ts'
import type { ProcessQuestion } from './output.ts'
import { makePlan } from './engine.ts'
import type { Order, Plan, PlanInput } from './engine.ts'
import { KINDS } from './sheets.ts'
import type { Kind, Rows } from './sheets.ts'

/**
 * What a production desk knows about its factory. Every list that comes in,
 * from a file or an ERP, is kept whole with its time; the newest of each kind
 * counts. What people answered, agreed, and reported lies on top of them, so a
 * new list never wipes out an answer and an old plan can be explained.
 */

const DAY = 86_400_000
/** After this a stock list says too little about today to promise a date from. */
export const STALE_MS = DAY
const HORIZON = 260
export const REASONS = ['material', 'machine', 'people', 'defects'] as const
export type Reason = (typeof REASONS)[number]

export type Snapshot<K extends Kind = Kind> = { id: string; kind: K; source: string; by_name: string; taken_at: number; rows: Rows[K]; notes: SnapshotNotes }
export type SnapshotNotes = { left_out?: string[]; unreadable?: { row: number; column: string; text: string }[]; skipped?: string[] }
export type MoveKind = 'supplier' | 'customer' | 'overtime' | 'rush' | 'split' | 'substitute' | 'sequence'
export type Rush = { customer: string; item: string; qty: number; turn: 'first' | 'last' }
/**
 * Something agreed or asked: a supplier's or customer's new date, overtime on a line, a rush order taken, an order
 * sent in two parts, another part used for one order, or a different order of work.
 */
export type Move = {
  id: string
  kind: MoveKind
  /** The purchase, order, or line it is about. */
  target: string
  /** Who has to agree; empty when it is the team's own decision. */
  party: string
  was: string
  wanted: string
  /** The late order it is meant to help. */
  helps: string
  letter: string
  rush: Rush | null
  /** For a split, how many go out on the first date. */
  qty: number | null
  state: 'asked' | 'agreed' | 'refused' | 'cancelled'
  by_name: string
  asked_at: number
  answered_at: number | null
}
export type Report = { id: string; line: string; order_id: string; item: string; date: string; target: number; qty: number; reason: Reason | null; by_id: number; by_name: string; made_at: number }
export type Assignment = { date: string; line: string; order_id: string; customer: string; item: string; qty: number }
export type Release = { id: string; at: number; by_name: string; dates: string[]; work: Assignment[]; changed: boolean; snapshots: string[] }

export type Question =
  | { key: string; kind: 'unit'; item: string; unit: string; base: string; qty: number; blocking: true }
  | { key: string; kind: 'arrived'; item: string; qty: number; supplier: string; due: string; blocking: false }
  | { key: string; kind: 'left_in'; item: string; qty: number; supplier: string; blocking: false }
  | { key: string; kind: 'left_out'; item: string; qty: number; customer: string; blocking: false }
  | { key: string; kind: 'rate'; item: string; lines: string[]; blocking: false }
  | { key: string; kind: 'lead'; item: string; blocking: false }
  | { key: string; kind: 'bom'; item: string; loop: boolean; blocking: false }
  | ProcessQuestion

let ready = false
export function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS pmc_snapshots (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      by_name TEXT NOT NULL,
      taken_at INTEGER NOT NULL,
      rows TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS pmc_snapshots_space ON pmc_snapshots (space_id, kind, taken_at DESC);
    CREATE TABLE IF NOT EXISTS pmc_facts (
      space_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      by_name TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (space_id, key)
    );
    CREATE TABLE IF NOT EXISTS pmc_moves (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      party TEXT NOT NULL,
      was TEXT NOT NULL,
      wanted TEXT NOT NULL,
      helps TEXT NOT NULL,
      letter TEXT NOT NULL,
      rush TEXT,
      state TEXT NOT NULL,
      by_name TEXT NOT NULL,
      asked_at INTEGER NOT NULL,
      answered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS pmc_moves_space ON pmc_moves (space_id, asked_at DESC);
    CREATE TABLE IF NOT EXISTS pmc_reports (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      line TEXT NOT NULL,
      order_id TEXT NOT NULL,
      item TEXT NOT NULL,
      date TEXT NOT NULL,
      target INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      reason TEXT,
      by_id INTEGER NOT NULL,
      by_name TEXT NOT NULL,
      made_at INTEGER NOT NULL,
      UNIQUE (space_id, line, order_id, date)
    );
    CREATE TABLE IF NOT EXISTS pmc_releases (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      by_name TEXT NOT NULL,
      dates TEXT NOT NULL,
      work TEXT NOT NULL,
      changed INTEGER NOT NULL,
      snapshots TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pmc_releases_space ON pmc_releases (space_id, at DESC);
    CREATE TABLE IF NOT EXISTS pmc_requests (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      vendor TEXT NOT NULL,
      lines TEXT NOT NULL,
      state TEXT NOT NULL,
      number TEXT NOT NULL,
      error TEXT NOT NULL,
      by_name TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pmc_requests_space ON pmc_requests (space_id, at DESC);
    CREATE TABLE IF NOT EXISTS pmc_arrivals (
      space_id TEXT NOT NULL,
      id TEXT NOT NULL,
      item TEXT NOT NULL,
      supplier TEXT NOT NULL,
      qty REAL NOT NULL,
      promised TEXT NOT NULL,
      gone_on TEXT,
      PRIMARY KEY (space_id, id, item)
    );
    CREATE TABLE IF NOT EXISTS pmc_output (
      connection_id TEXT NOT NULL,
      date TEXT NOT NULL,
      item TEXT NOT NULL,
      name TEXT NOT NULL,
      work_order TEXT NOT NULL,
      orders TEXT NOT NULL,
      process TEXT NOT NULL,
      equipment TEXT NOT NULL,
      qty REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pmc_output_day ON pmc_output (connection_id, date);
  `)
  const columns = database.prepare("SELECT name FROM pragma_table_info('pmc_moves')").all() as { name: string }[]
  if (!columns.some((column) => column.name === 'qty')) database.exec('ALTER TABLE pmc_moves ADD COLUMN qty INTEGER')
  ready = true
  return database
}

export const today = (now = Date.now()) => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10)

export function inTransaction<T>(work: () => T): T {
  const database = store()
  if (database.isTransaction) return work()
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

// ---------------------------------------------------------------------------
// What came in

/** The newest thirty of a kind stay, and every one a published plan was made from. */
const KEPT = 30

export function keepSnapshots(spaceId: string, source: string, byName: string, lists: { kind: Kind; rows: Rows[Kind]; notes?: SnapshotNotes }[], at = Date.now()): void {
  inTransaction(() => {
    const latest = store().prepare('SELECT id, source, rows FROM pmc_snapshots WHERE space_id = ? AND kind = ? ORDER BY taken_at DESC, rowid DESC LIMIT 1')
    const insert = store().prepare('INSERT INTO pmc_snapshots (id, space_id, kind, source, by_name, taken_at, rows, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    for (const { kind, rows, notes } of lists) {
      if (kind === 'incoming') followPurchases(spaceId, rows as Rows['incoming'], today(at))
      const last = latest.get(spaceId, kind) as { id: string; source: string; rows: string } | undefined
      // A system read again with nothing new only confirms the list it gave before.
      if (last && last.source === source && last.rows === JSON.stringify(rows)) {
        store().prepare('UPDATE pmc_snapshots SET taken_at = ? WHERE id = ?').run(at, last.id)
        continue
      }
      insert.run(crypto.randomUUID(), spaceId, kind, source, byName, at, JSON.stringify(rows), JSON.stringify(notes ?? {}))
      store()
        .prepare('DELETE FROM pmc_snapshots WHERE space_id = ? AND kind = ? AND id NOT IN (SELECT id FROM pmc_snapshots WHERE space_id = ? AND kind = ? ORDER BY taken_at DESC, rowid DESC LIMIT ?) AND NOT EXISTS (SELECT 1 FROM pmc_releases WHERE space_id = ? AND instr(snapshots, pmc_snapshots.id) > 0)')
        .run(spaceId, kind, spaceId, kind, KEPT, spaceId)
    }
  })
}

/**
 * Purchases from the day they were first seen to the day they left the list,
 * which is when they had all arrived. The first date promised is the one kept to.
 */
function followPurchases(spaceId: string, rows: Rows['incoming'], date: string): void {
  const add = store().prepare('INSERT INTO pmc_arrivals (space_id, id, item, supplier, qty, promised, gone_on) VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT (space_id, id, item) DO UPDATE SET gone_on = NULL')
  for (const row of rows) if (row.id && row.supplier) add.run(spaceId, row.id, row.item, row.supplier, row.qty, row.due)
  const there = new Set(rows.map((row) => `${row.id}\n${row.item}`))
  const open = store().prepare('SELECT id, item FROM pmc_arrivals WHERE space_id = ? AND gone_on IS NULL').all(spaceId) as { id: string; item: string }[]
  const gone = store().prepare('UPDATE pmc_arrivals SET gone_on = ? WHERE space_id = ? AND id = ? AND item = ?')
  for (const row of open) if (!there.has(`${row.id}\n${row.item}`)) gone.run(date, spaceId, row.id, row.item)
}
export type Arrival = { id: string; item: string; supplier: string; promised: string; gone_on: string }
/** What came in, newest first. */
export function arrivals(spaceId: string, since: string): Arrival[] {
  return store().prepare('SELECT id, item, supplier, promised, gone_on FROM pmc_arrivals WHERE space_id = ? AND gone_on >= ? ORDER BY gone_on DESC').all(spaceId, since) as Arrival[]
}
export function addArrivals(spaceId: string, rows: Arrival[]): void {
  const add = store().prepare('INSERT OR REPLACE INTO pmc_arrivals (space_id, id, item, supplier, qty, promised, gone_on) VALUES (?, ?, ?, ?, 0, ?, ?)')
  for (const row of rows) add.run(spaceId, row.id, row.item, row.supplier, row.promised, row.gone_on)
}

/** Lists read from a connected system are named "system:<vendor>" or, for the sample factory, "demo:<vendor>"; a file's by its path. */
export const isSystemSource = (source: string) => /^(system|demo):/.test(source)

type Current = { [K in Kind]?: Snapshot<K> }
/** A kept list never changes, so a large one is parsed once. */
const parsed = new Map<string, unknown>()
function rowsOf(id: string): unknown {
  const rows = parsed.get(id) ?? JSON.parse((store().prepare('SELECT rows FROM pmc_snapshots WHERE id = ?').get(id) as { rows: string }).rows)
  parsed.delete(id)
  parsed.set(id, rows)
  if (parsed.size > 60) parsed.delete(parsed.keys().next().value!)
  return rows
}
export function currentLists(spaceId: string): Current {
  const latest = store().prepare('SELECT id, kind, source, by_name, taken_at, notes FROM pmc_snapshots WHERE space_id = ? AND kind = ? ORDER BY taken_at DESC, rowid DESC LIMIT 1')
  return Object.fromEntries(
    KINDS.flatMap((kind) => {
      const row = latest.get(spaceId, kind) as Record<string, unknown> | undefined
      return row ? [[kind, { ...row, rows: rowsOf(String(row.id)), notes: JSON.parse(String(row.notes)) }]] : []
    })
  ) as Current
}

export function facts(spaceId: string): Map<string, string> {
  return new Map((store().prepare('SELECT key, value FROM pmc_facts WHERE space_id = ?').all(spaceId) as { key: string; value: string }[]).map((row) => [row.key, row.value]))
}
export function setFact(spaceId: string, key: string, value: string, byName: string): void {
  store()
    .prepare('INSERT INTO pmc_facts (space_id, key, value, by_name, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (space_id, key) DO UPDATE SET value = excluded.value, by_name = excluded.by_name, at = excluded.at')
    .run(spaceId, key, value, byName, Date.now())
}
export function dropFact(spaceId: string, key: string): void {
  store().prepare('DELETE FROM pmc_facts WHERE space_id = ? AND key = ?').run(spaceId, key)
}

export function moves(spaceId: string): Move[] {
  return (store().prepare('SELECT * FROM pmc_moves WHERE space_id = ? ORDER BY asked_at DESC, rowid DESC LIMIT 1000').all(spaceId) as Record<string, unknown>[]).map((row) => ({ ...(row as unknown as Move), rush: row.rush ? (JSON.parse(String(row.rush)) as Rush) : null }))
}
export function addMove(spaceId: string, move: Omit<Move, 'id' | 'asked_at' | 'answered_at' | 'qty'> & { qty?: number }): Move {
  const made: Move = { ...move, qty: move.qty ?? null, id: crypto.randomUUID(), asked_at: Date.now(), answered_at: move.state === 'asked' ? null : Date.now() }
  store()
    .prepare('INSERT INTO pmc_moves (id, space_id, kind, target, party, was, wanted, helps, letter, rush, qty, state, by_name, asked_at, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(made.id, spaceId, made.kind, made.target, made.party, made.was, made.wanted, made.helps, made.letter, made.rush && JSON.stringify(made.rush), made.qty, made.state, made.by_name, made.asked_at, made.answered_at)
  return made
}
export function settleMove(spaceId: string, id: string, state: 'agreed' | 'refused' | 'cancelled'): void {
  const changed = store().prepare(`UPDATE pmc_moves SET state = ?, answered_at = ? WHERE space_id = ? AND id = ? AND state IN ('asked', 'agreed')`).run(state, Date.now(), spaceId, id)
  if (changed.changes === 0) throw new BoxProblem('this is already settled', 409)
}

export function reports(spaceId: string, since: string): Report[] {
  return store().prepare('SELECT id, line, order_id, item, date, target, qty, reason, by_id, by_name, made_at FROM pmc_reports WHERE space_id = ? AND date >= ? ORDER BY made_at DESC').all(spaceId, since) as Report[]
}
/** One report per line, order, and day: sending it again corrects it, and an older one arriving late changes nothing. */
export function saveReport(spaceId: string, report: Report): void {
  store()
    .prepare(
      `INSERT INTO pmc_reports (id, space_id, line, order_id, item, date, target, qty, reason, by_id, by_name, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (space_id, line, order_id, date) DO UPDATE SET qty = excluded.qty, reason = excluded.reason, by_id = excluded.by_id, by_name = excluded.by_name, made_at = excluded.made_at WHERE excluded.made_at >= made_at
       ON CONFLICT (id) DO NOTHING`
    )
    .run(report.id, spaceId, report.line, report.order_id, report.item, report.date, report.target, report.qty, report.reason, report.by_id, report.by_name, report.made_at)
}

/** What the lines were told to do on a day, by the newest release that covers it. */
export function assignedOn(spaceId: string, date: string): Assignment[] {
  const rows = store().prepare('SELECT dates, work FROM pmc_releases WHERE space_id = ? ORDER BY at DESC, rowid DESC LIMIT 60').all(spaceId) as { dates: string; work: string }[]
  const row = rows.find((release) => (JSON.parse(release.dates) as string[]).includes(date))
  return row ? (JSON.parse(row.work) as Assignment[]).filter((work) => work.date === date) : []
}

export function lastRelease(spaceId: string): Release | null {
  const row = store().prepare('SELECT id, at, by_name, dates, work, changed, snapshots FROM pmc_releases WHERE space_id = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(spaceId) as Record<string, unknown> | undefined
  return row ? ({ ...row, changed: row.changed === 1, dates: JSON.parse(String(row.dates)), work: JSON.parse(String(row.work)), snapshots: JSON.parse(String(row.snapshots)) } as Release) : null
}
export function addRelease(spaceId: string, release: Omit<Release, 'id' | 'at'>): void {
  store()
    .prepare('INSERT INTO pmc_releases (id, space_id, at, by_name, dates, work, changed, snapshots) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), spaceId, Date.now(), release.by_name, JSON.stringify(release.dates), JSON.stringify(release.work), release.changed ? 1 : 0, JSON.stringify(release.snapshots))
}

// ---------------------------------------------------------------------------
// Units

/** Words for one piece in the languages the lists come in. */
const PIECES = new Set(['pcs', 'pc', 'pce', 'piece', 'pieces', 'ea', 'each', 'unit', 'cai', 'chiec', 'con', 'bo', 'set', '个', '件', '只', '台', '套', '片', '块', '支', '条'])
const METRIC: Record<string, [kind: string, size: number]> = {
  kg: ['mass', 1000], 公斤: ['mass', 1000], 千克: ['mass', 1000], g: ['mass', 1], gr: ['mass', 1], gram: ['mass', 1], 克: ['mass', 1], tan: ['mass', 1_000_000], ton: ['mass', 1_000_000], 吨: ['mass', 1_000_000],
  m: ['length', 1000], met: ['length', 1000], 米: ['length', 1000], cm: ['length', 10], 厘米: ['length', 10], mm: ['length', 1], 毫米: ['length', 1],
  l: ['volume', 1000], lit: ['volume', 1000], 升: ['volume', 1000], ml: ['volume', 1], 毫升: ['volume', 1],
}
/** How many `to` are in one `from`; null when only the factory can say, such as how many pieces a box holds. */
export function unitFactor(from: string, to: string): number | null {
  const [a, b] = [headerKey(from), headerKey(to)]
  if (!a || !b || a === b || (PIECES.has(a) && PIECES.has(b))) return 1
  const [left, right] = [METRIC[a], METRIC[b]]
  return left && right && left[0] === right[0] ? left[1] / right[1] : null
}

// ---------------------------------------------------------------------------
// Putting it together

export type Factory = {
  lists: Current
  /** Null while a needed list is missing. */
  input: PlanInput | null
  missing: Kind[]
  questions: Question[]
  customers: Map<string, string>
  name: (item: string) => string
  /** The code behind a code or a name someone wrote; undefined when no product or part has it. */
  find: (text: string) => string | undefined
  stale: boolean
  calendar: WorkCalendar
  /** Finished today by the MES, by order. */
  counted: Map<string, number>
}
const NEEDED: Kind[] = ['orders', 'bom', 'stock']

/** One page asks for it several times, and a large factory takes a while to put together. */
const built = new Map<string, { key: string; factory: Omit<Factory, 'stale'> }>()
/** The calculation's input from the newest lists and everything people said since. */
export function factoryOf(space: { id: string; workspace_id: number }, now = Date.now()): Factory {
  const lists = currentLists(space.id)
  const known = facts(space.id)
  const calendar = workCalendar(space.workspace_id)
  const mes = finishedOutput(space.id, known)
  const told = reports(space.id, today(now - 120 * DAY))
  const said = moves(space.id)
  const release = lastRelease(space.id)
  const key = createHash('sha1').update(JSON.stringify([today(now), calendar, KINDS.map((kind) => [lists[kind]?.id, lists[kind]?.taken_at]), [...known], mes, told, said, release?.id])).digest('base64')
  const same = built.get(space.id)
  const stale = lists.stock !== undefined && now - lists.stock.taken_at > STALE_MS
  if (same?.key === key) return { ...same.factory, stale }
  const factory = build(space, now, { lists, known, calendar, mes, told, said, release })
  built.delete(space.id)
  built.set(space.id, { key, factory })
  if (built.size > 30) built.delete(built.keys().next().value!)
  return { ...factory, stale }
}
type Told = { lists: Current; known: Map<string, string>; calendar: WorkCalendar; mes: ReturnType<typeof finishedOutput>; told: Report[]; said: Move[]; release: Release | null }
function build(space: { id: string; workspace_id: number }, now: number, { lists, known, calendar, mes, told, said, release }: Told): Omit<Factory, 'stale'> {
  const missing = NEEDED.filter((kind) => !lists[kind])
  const [orders, bom, stock, incoming, capacity, master] = [lists.orders?.rows ?? [], lists.bom?.rows ?? [], lists.stock?.rows ?? [], lists.incoming?.rows ?? [], lists.capacity?.rows ?? [], lists.items?.rows ?? []]

  // One list may write the code and another only the name: a name that belongs to one code stands for it.
  const names = new Map<string, string>()
  const codes = new Map<string, string>()
  const byName = new Map<string, Set<string>>()
  const learn = (code: string, name: string) => {
    if (!code) return
    if (!codes.has(headerKey(code))) codes.set(headerKey(code), code)
    if (!name || headerKey(name) === headerKey(code)) return
    if (!names.has(code)) names.set(code, name)
    byName.set(headerKey(name), (byName.get(headerKey(name)) ?? new Set()).add(code))
  }
  for (const row of master) learn(row.item, row.name)
  for (const row of bom) {
    learn(row.parent, row.parent_name)
    learn(row.child, row.name)
  }
  for (const row of [...stock, ...incoming, ...orders, ...capacity]) learn(row.item, row.name)
  const codeOf = (text: string): string => {
    const same = [...(byName.get(headerKey(text)) ?? [])]
    return same.length === 1 ? same[0]! : (codes.get(headerKey(text)) ?? text)
  }

  const questions: Question[] = []
  const number = (key: string) => {
    const value = known.get(key)
    return value === undefined ? undefined : Number(value)
  }
  // Parts are counted in the unit the parts list uses, else in the item list's.
  const base = new Map<string, string>()
  for (const row of [...bom.map((line) => ({ item: line.child, unit: line.unit })), ...master, ...stock]) if (row.unit && !base.has(codeOf(row.item))) base.set(codeOf(row.item), row.unit)
  const inBase = (item: string, qty: number, unit: string): number => {
    const target = base.get(item) ?? unit
    const factor = number(`unit:${item}:${headerKey(unit)}`) ?? unitFactor(unit, target)
    if (factor !== null) return qty * factor
    const key = `unit:${item}:${headerKey(unit)}`
    if (qty > 0 && !questions.some((question) => question.key === key)) questions.push({ key, kind: 'unit', item, unit, base: target, qty, blocking: true })
    return 0
  }

  const agreed = said.filter((move) => move.state === 'agreed')
  const running = new Set(release && release.dates.at(-1)! >= today(now) ? release.work.map((work) => work.order_id) : [])
  const [ordersAt, stockAt] = [lists.orders?.taken_at ?? 0, lists.stock?.taken_at ?? 0]
  const counted = new Set(stock.map((row) => codeOf(row.item)))
  // A sheet made after a report holds it. A system read every quarter of an hour does not yet: the office books the day's output later, so it counts as booked from the next day.
  const live = (kind: 'orders' | 'stock') => isSystemSource(lists[kind]?.source ?? '')
  type Made = Pick<Report, 'order_id' | 'item' | 'date' | 'qty' | 'made_at'>
  const inStock = (report: Made) => (live('stock') ? report.date < today(stockAt) : report.made_at <= stockAt)
  // A system's order list says what was shipped, not what was made.
  const inOrders = (report: Made) => !live('orders') && report.made_at <= ordersAt

  // The MES and the line may both report the same pieces of a day: the larger count is taken, never the sum.
  for (const question of mes.questions) questions.push({ ...question, item: codeOf(question.item) })
  const machine = new Map<string, number>()
  const person = new Map<string, number>()
  const dayOf = (row: { item: string; date: string }) => `${row.date}|${codeOf(row.item)}`
  for (const row of mes.rows) machine.set(dayOf(row), (machine.get(dayOf(row)) ?? 0) + row.qty)
  for (const row of told) person.set(dayOf(row), (person.get(dayOf(row)) ?? 0) + row.qty)
  const byMachine = (row: { item: string; date: string }) => (machine.get(dayOf(row)) ?? 0) > (person.get(dayOf(row)) ?? 0)
  const made: Made[] = told.filter((report) => !byMachine(report))
  const open = new Map(orders.map((row) => [row.id, row.qty - row.done]))
  for (const row of mes.rows.filter(byMachine)) {
    const item = codeOf(row.item)
    const entry = { item, date: row.date, made_at: Math.min(now, Date.parse(`${row.date}T23:59:59+07:00`)) }
    const candidates = orders
      .filter((order) => codeOf(order.item) === item && (row.orders.length === 0 || row.orders.some((id) => order.id === id || order.id.startsWith(`${id}/`))))
      .sort((a, b) => a.due.localeCompare(b.due))
    let left = row.qty
    // Output that names no order goes to the open ones by date, and only while the stock list does not hold it: older pieces were for orders long gone.
    if (row.orders.length > 0 || !inStock({ ...entry, order_id: '', qty: left })) {
      for (const order of candidates) {
        const qty = Math.min(left, Math.max(0, open.get(order.id) ?? 0))
        if (qty <= 0) continue
        open.set(order.id, open.get(order.id)! - qty)
        left -= qty
        made.push({ ...entry, order_id: order.id, qty })
      }
    }
    // Pieces for no known order still used up parts.
    if (left > 0) made.push({ ...entry, order_id: '', qty: left })
  }

  const customers = new Map<string, string>()
  const place = new Map((agreed.find((move) => move.kind === 'sequence')?.wanted.split('\n') ?? []).map((id, at) => [id, at]))
  const swaps = (id: string) => {
    const own = agreed.filter((move) => move.kind === 'substitute' && move.helps === id)
    return own.length > 0 ? { swap: Object.fromEntries(own.map((move) => [move.target, move.wanted])) } : {}
  }
  const planned: Order[] = orders.flatMap((row) => {
    const item = codeOf(row.item)
    const own = made.filter((report) => report.order_id === row.id && !inOrders(report))
    const sum = (list: Made[]) => list.reduce((total, report) => total + report.qty, 0)
    // A newer list already holds what was reported before it: the order list as done, or the stock list as finished goods.
    const since = sum(own.filter((report) => !(counted.has(item) && inStock(report))))
    const key = `left_out:${row.id}:${row.qty}`
    const left = row.partial ? number(key) : undefined
    if (row.partial && left === undefined) questions.push({ key, kind: 'left_out', item, qty: row.qty, customer: row.customer, blocking: false })
    const out = left === undefined ? row.done : row.qty - left
    // What a system says was shipped is among what the lines reported, unless the stock list tells the two apart.
    const done = live('orders') && !counted.has(item) ? Math.max(out + sum(own.filter((report) => !inStock(report))), since) : out + since
    customers.set(row.id, row.customer)
    const due = agreed.find((move) => move.kind === 'customer' && move.target === row.id && move.was === row.due)?.wanted ?? row.due
    const order: Order = { id: row.id, customer: row.customer, item, qty: row.qty, done: Math.min(row.qty, done), due, turn: done > 0 || running.has(row.id) ? 'running' : 'normal', ...(place.has(row.id) ? { rank: place.get(row.id)! } : {}), ...swaps(row.id) }
    const split = agreed.find((move) => move.kind === 'split' && move.target === row.id && move.was === row.due)
    if (!split?.qty || split.qty >= row.qty) return [order]
    // The rest is its own order from here on, with its own date and its own reports.
    const rest = `${row.id}${REST}`
    customers.set(rest, row.customer)
    const restDone = sum(made.filter((report) => report.order_id === rest && !inOrders(report)))
    const first = Math.min(split.qty, order.done)
    return [{ ...order, qty: split.qty, done: first }, { ...order, id: rest, qty: row.qty - split.qty, done: Math.min(row.qty - split.qty, order.done - first + restDone), due: split.wanted, turn: restDone > 0 || running.has(rest) ? 'running' : 'normal' }]
  })
  for (const move of agreed) {
    if (move.kind !== 'rush' || !move.rush) continue
    const { customer, item, qty, turn } = move.rush
    // Once the order list holds it as well, the list counts.
    if (ordersAt > move.asked_at && planned.some((order) => order.item === item && order.qty === qty && headerKey(order.customer) === headerKey(customer))) continue
    const done = made.filter((report) => report.order_id === move.target && !(counted.has(item) && inStock(report))).reduce((sum, report) => sum + report.qty, 0)
    customers.set(move.target, customer)
    planned.push({ id: move.target, customer, item, qty, done: Math.min(qty, done), due: move.wanted, turn: done > 0 || running.has(move.target) ? 'running' : turn })
  }

  const usable = new Map<string, number>()
  for (const row of stock) {
    const item = codeOf(row.item)
    usable.set(item, (usable.get(item) ?? 0) + inBase(item, Math.max(0, row.qty - row.inspecting - row.blocked), row.unit))
  }
  const lines = bom.map((row) => ({ parent: codeOf(row.parent), child: codeOf(row.child), qty: row.qty, scrap: row.scrap, substitutes: row.substitutes.map(codeOf) }))
  // What a line made since the stock list was taken has used up its parts.
  for (const report of made) {
    if (inStock(report)) continue
    for (const line of lines) if (line.parent === report.item && usable.has(line.child)) usable.set(line.child, Math.max(0, usable.get(line.child)! - report.qty * line.qty * (1 + line.scrap)))
  }

  const coming = incoming.flatMap((row) => {
    const item = codeOf(row.item)
    const leftKey = `left_in:${row.id}:${row.qty}`
    const left = row.partial ? number(leftKey) : undefined
    if (row.partial && left === undefined) questions.push({ key: leftKey, kind: 'left_in', item, qty: row.qty, supplier: row.supplier, blocking: false })
    let due = agreed.find((move) => move.kind === 'supplier' && move.target === row.id && move.was === row.due)?.wanted ?? row.due
    const key = `arrived:${row.id}:${due}`
    const answer = known.get(key)
    if (answer === 'yes') return []
    if (answer) due = answer
    else if (due < today(now)) questions.push({ key, kind: 'arrived', item, qty: left ?? row.qty, supplier: row.supplier, due, blocking: false })
    const qty = inBase(item, left ?? row.qty, row.unit)
    return qty > 0 ? [{ id: row.id, item, qty, due, supplier: row.supplier }] : []
  })

  const rates = new Map<string, Record<string, number>>()
  const rate = (line: string, item: string, perDay: number) => rates.set(line, { ...rates.get(line), [item]: perDay })
  for (const row of capacity) if (row.per_day > 0) rate(row.line, codeOf(row.item), row.per_day)
  for (const [key, value] of known) {
    if (!key.startsWith('rate:')) continue
    const { line, per_day } = JSON.parse(value) as { line: string; per_day: number }
    rate(line, key.slice(5), per_day)
  }
  const reported = new Set(told.filter((report) => report.date === today(now)).map((report) => report.line))

  const items = new Map<string, PlanInput['items'][number]>()
  for (const code of new Set([...codes.values()].map(codeOf))) items.set(code, { code, name: names.get(code) ?? code, unit: base.get(code) ?? '', lead_days: number(`lead:${code}`) ?? null, safety: 0, min_order: 0 })
  for (const row of master) {
    const item = items.get(codeOf(row.item))
    if (item) Object.assign(item, { lead_days: item.lead_days ?? row.lead_days, safety: row.safety, min_order: row.min_order })
  }

  const input: PlanInput = {
    workdays: horizon(calendar, now),
    items: [...items.values()],
    bom: lines,
    stock: [...usable].map(([item, qty]) => ({ item, usable: qty })),
    incoming: coming,
    orders: planned.filter((order) => order.qty > order.done),
    lines: [...rates]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, perDay]) => {
        // What the MES counted today took its share of the day.
        const used = made.reduce((share, row) => share + (row.date === today(now) && byMachine(row) && [...rates].find(([, items]) => items[row.item])?.[0] === id ? row.qty / perDay[row.item]! : 0), 0)
        const extra = agreed.find((move) => move.kind === 'overtime' && move.target === id && move.wanted >= today(now))
        return { id, name: id, rates: perDay, changeover: 0, reported_today: reported.has(id), ...(used > 0 ? { used_today: Math.min(1, used) } : {}), ...(extra ? { overtime: { until: extra.wanted, share: OVERTIME_SHARE } } : {}) }
      }),
  }
  // Only what open orders are made of is worth a question: a factory's stock list holds thousands of other parts.
  const used = new Set(input.orders.map((order) => order.item))
  const partsOf = Map.groupBy(lines, (line) => line.parent)
  for (const item of used) for (const line of partsOf.get(item) ?? []) for (const part of [line.child, ...line.substitutes]) used.add(part)
  return {
    lists,
    input: missing.length === 0 ? input : null,
    missing,
    questions: questions.filter((question) => used.has(question.item)),
    customers,
    name: (item) => names.get(item) ?? item,
    find: (text) => {
      const code = codeOf(text.trim())
      return items.has(code) ? code : undefined
    },
    calendar,
    counted: made.reduce((map, row) => (row.date === today(now) && byMachine(row) ? map.set(row.order_id, (map.get(row.order_id) ?? 0) + row.qty) : map), new Map<string, number>()),
  }
}

/** Marks the second part of an order sent in two. */
export const REST = ' (2)'

/** Two hours after an eight-hour day. */
export const OVERTIME_SHARE = 0.25

function horizon(calendar: WorkCalendar, now: number): string[] {
  const holidays = new Set(calendar.holidays.map((day) => day.date))
  const days: string[] = []
  for (let time = now; days.length < HORIZON; time += DAY) if (isWorkday(calendar, today(time), holidays)) days.push(today(time))
  return days
}

const plans = new WeakMap<PlanInput, Plan>()
/** The plan, and what it still has to ask because the calculation came to a stop on it. */
export function planOf(factory: Factory): { plan: Plan | null; questions: Question[] } {
  if (!factory.input) return { plan: null, questions: factory.questions }
  if (factory.questions.some((question) => question.blocking)) return { plan: null, questions: factory.questions }
  const plan = plans.get(factory.input) ?? makePlan(factory.input)
  plans.set(factory.input, plan)
  const asked = new Map<string, Question>()
  for (const { kind, item } of plan.orders.flatMap((order) => order.gaps)) {
    if (kind === 'no_rate') asked.set(`rate:${item}`, { key: `rate:${item}`, kind: 'rate', item, lines: factory.input.lines.map((line) => line.id), blocking: false })
    if (kind === 'no_lead') asked.set(`lead:${item}`, { key: `lead:${item}`, kind: 'lead', item, blocking: false })
    if (kind === 'no_bom' || kind === 'bom_loop') asked.set(`bom:${item}`, { key: `bom:${item}`, kind: 'bom', item, loop: kind === 'bom_loop', blocking: false })
  }
  return { plan, questions: [...factory.questions, ...asked.values()] }
}

/** Keeps an answer to a question the desk is asking now; anything else is refused. How long a part takes to buy may be said at any time: a rush order can need it first. */
export function answer(space: { id: string; workspace_id: number }, key: string, value: unknown, byName: string): void {
  const factory = factoryOf(space)
  const part = key.startsWith('lead:') ? key.slice(5) : ''
  const question = planOf(factory).questions.find((item) => item.key === key) ?? (part && factory.find(part) === part ? { kind: 'lead' as const } : undefined)
  if (!question) throw new BoxProblem('this question is already answered', 409)
  const positive = (raw: unknown, most: number) => {
    const parsed = Number(raw)
    if (raw === '' || raw === null || !Number.isFinite(parsed) || parsed <= 0 || parsed > most) throw new BoxProblem('enter a number above zero')
    return parsed
  }
  if (question.kind === 'unit') setFact(space.id, key, String(positive(value, 1_000_000)), byName)
  else if (question.kind === 'lead') setFact(space.id, key, String(Math.ceil(positive(value, 365))), byName)
  else if (question.kind === 'arrived') {
    if (value !== 'yes' && !(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && value >= today())) throw new BoxProblem('a date is YYYY-MM-DD and not in the past')
    setFact(space.id, key, value, byName)
  } else if (question.kind === 'left_in' || question.kind === 'left_out') {
    const left = Number(value)
    if (value === '' || value === null || !Number.isFinite(left) || left < 0 || left > question.qty) throw new BoxProblem('enter a quantity up to what was ordered')
    setFact(space.id, key, String(left), byName)
  } else if (question.kind === 'process') {
    if (!question.processes.some((process) => process.name === value)) throw new BoxProblem('choose one of the processes')
    setFact(space.id, key, String(value), byName)
  } else if (question.kind === 'rate') {
    const { line, per_day } = (value ?? {}) as { line?: unknown; per_day?: unknown }
    const name = typeof line === 'string' ? line.trim().slice(0, 40) : ''
    if (!name) throw new BoxProblem('name the line')
    setFact(space.id, key, JSON.stringify({ line: name, per_day: positive(per_day, 10_000_000) }), byName)
  } else throw new BoxProblem('add this product to the parts list')
}

export const nextWorkday = (calendar: WorkCalendar, date: string) => addWorkdays(calendar, Date.parse(`${date}T05:00:00Z`), 1)
