/**
 * The production plan as arithmetic: which order finishes when, what each one
 * waits for, and what has to be bought. No model, clock, or database: the same
 * input always gives the same plan, so any date on screen can be worked out again.
 *
 * Orders are taken in turn: those already running, then rush orders, then by
 * due date. Each takes its parts from stock and from purchases on the way,
 * starts once every part is usable and its line has room, and runs through.
 */

export type Item = {
  code: string
  name: string
  unit: string
  /** Working days to buy it, or to make it when it has parts of its own; null when nobody has said. */
  lead_days: number | null
  /** Kept in reserve: dates may use it, purchases fill it up again. */
  safety: number
  /** Smallest quantity a supplier accepts. */
  min_order: number
}
/** `qty` of `child` goes into one `parent`; `scrap` is the share lost, such as 0.02. */
export type BomLine = { parent: string; child: string; qty: number; scrap: number; substitutes: string[] }
/** Only what may be used: goods waiting for inspection and defects stay out of `usable`. */
export type Stock = { item: string; usable: number }
export type Incoming = { id: string; item: string; qty: number; due: string; supplier: string }
export type Turn = 'running' | 'first' | 'normal' | 'last'
export type Order = { id: string; customer: string; item: string; qty: number; done: number; due: string; turn: Turn; /** Place among orders of the same turn, before their dates. */ rank?: number; /** Parts this order takes another part for. */ swap?: Record<string, string> }
export type Line = {
  id: string
  name: string
  /** Pieces a day by item. */
  rates: Record<string, number>
  /** Share of a day lost when an order starts. */
  changeover: number
  /** Today's output is in, so today has no room left. */
  reported_today: boolean
  /** Share of today already spent, when a machine counts pieces as they are made. */
  used_today?: number
  /** Extra room each day up to a date, such as 0.25 for two hours after an eight-hour shift. */
  overtime?: { until: string; share: number }
}
export type PlanInput = {
  /** Working days in order; the first is today, or the next working day. */
  workdays: string[]
  items: Item[]
  bom: BomLine[]
  stock: Stock[]
  incoming: Incoming[]
  orders: Order[]
  lines: Line[]
}

/** Why an order has no finish date. */
export type Gap = { kind: 'no_bom' | 'no_rate' | 'no_lead' | 'bom_loop' | 'too_far'; item: string }
export type PartUse = { item: string; need: number; stock: number; coming: number; make: number; buy: number; usable_on: string | null; incoming: string[] }
export type OrderPlan = {
  id: string
  line: string | null
  /** Finished pieces already in the warehouse that go to this order. */
  from_stock: number
  /** The first day every part is usable; null when that is not known. */
  ready: string | null
  start: string | null
  finish: string | null
  /** Working days after the promised date. */
  late: number
  /** The parts that decide `ready`, when it is later than the first day. */
  waits_for: string[]
  days: { date: string; qty: number }[]
  parts: PartUse[]
  gaps: Gap[]
  /** Counts on a purchase whose date has already passed. */
  uncertain: boolean
}
export type MaterialPlan = {
  item: string
  need: number
  stock: number
  coming: number
  /** What the orders lack. */
  short: number
  /** What to order: the shortage and the reserve, at least the supplier's smallest quantity. */
  order: number
  /** The first day a planned order needs what must be bought. */
  needed_on: string | null
  substitutes: { item: string; free: number }[]
}
export type Plan = { orders: OrderPlan[]; materials: MaterialPlan[] }

const TURNS: Turn[] = ['running', 'first', 'normal', 'last']
// 1.02 × 50 is 51.00000000000001 in floating point and must not become 52.
const tidy = (value: number) => Math.round(value * 1e6) / 1e6
const up = (value: number) => Math.ceil(tidy(value))
const NEVER = Number.POSITIVE_INFINITY

type Lot = { day: number; qty: number; from: 'stock' | 'coming'; id: string; overdue: boolean }

/** A trial changes orders, purchases, or lines, so what follows from the parts lists alone is worked out once. */
const structures = new WeakMap<BomLine[], ReturnType<typeof structureOf>>()
function structureOf(bom: BomLine[]) {
  const children = new Map<string, BomLine[]>()
  const substitutes = new Map<string, Set<string>>()
  for (const line of bom) {
    const list = children.get(line.parent)
    if (list) list.push(line)
    else children.set(line.parent, [line])
    if (line.substitutes.length > 0) substitutes.set(line.child, new Set([...(substitutes.get(line.child) ?? []), ...line.substitutes]))
  }
  return { children, substitutes, ...levels(children) }
}
const catalogs = new WeakMap<Item[], Map<string, Item>>()

export function makePlan(input: PlanInput): Plan {
  const { workdays } = input
  if (workdays.length === 0) throw new Error('the plan needs at least one working day')
  const items = catalogs.get(input.items) ?? new Map(input.items.map((item) => [item.code, item]))
  catalogs.set(input.items, items)
  const structure = structures.get(input.bom) ?? structureOf(input.bom)
  structures.set(input.bom, structure)
  const { children, substitutes, level, looped } = structure

  const after = (date: string) => {
    const at = workdays.findIndex((day) => day > date)
    return at === -1 ? NEVER : at
  }
  /** The last working day on or before a date; -1 when it has passed. */
  const by = (date: string) => {
    const at = after(date)
    return at === NEVER ? workdays.length - 1 : at - 1
  }
  const dateAt = (day: number) => workdays[day] ?? null

  const lots = new Map<string, Lot[]>()
  const addLot = (item: string, lot: Lot) => {
    const list = lots.get(item)
    if (list) list.push(lot)
    else lots.set(item, [lot])
  }
  for (const { item, usable } of input.stock) if (usable > 0) addLot(item, { day: 0, qty: usable, from: 'stock', id: '', overdue: false })
  for (const { id, item, qty, due } of input.incoming) {
    if (qty <= 0) continue
    // Usable the working day after it arrives, once inspected. An overdue one can arrive today at the earliest.
    const overdue = due < workdays[0]!
    addLot(item, { day: overdue ? 1 : after(due), qty, from: 'coming', id, overdue })
  }
  for (const list of lots.values()) list.sort((a, b) => a.day - b.day)

  const room = new Map(input.lines.map((line) => [line.id, workdays.map((date, day) => (day === 0 && line.reported_today ? 0 : 1 + (line.overtime && date <= line.overtime.until ? line.overtime.share : 0) - (day === 0 ? (line.used_today ?? 0) : 0)))]))
  const full = new Map([...room].map(([id, days]) => [id, [...days]]))
  const materials = new Map<string, MaterialPlan>()
  const material = (item: string) => {
    const known = materials.get(item)
    if (known) return known
    const made: MaterialPlan = { item, need: 0, stock: 0, coming: 0, short: 0, order: 0, needed_on: null, substitutes: [] }
    materials.set(item, made)
    return made
  }

  const queue = input.orders
    .filter((order) => order.qty > order.done)
    .sort((a, b) => TURNS.indexOf(a.turn) - TURNS.indexOf(b.turn) || (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.due.localeCompare(b.due) || a.id.localeCompare(b.id))

  const planned = queue.map((order): OrderPlan => {
    const gaps: Gap[] = []
    const uses = new Map<string, PartUse & { day: number }>()
    let uncertain = false

    /** Takes what is there, by date, and says when the last of it is usable. */
    const take = (item: string, need: number) => {
      const use = { item, need, stock: 0, coming: 0, make: 0, buy: 0, usable_on: null, incoming: [] as string[], day: 0 }
      let open = need
      for (const lot of lots.get(item) ?? []) {
        const amount = Math.min(open, lot.qty)
        if (amount <= 0) continue
        lot.qty = tidy(lot.qty - amount)
        open = tidy(open - amount)
        use[lot.from] = tidy(use[lot.from] + amount)
        use.day = Math.max(use.day, lot.day)
        if (lot.from === 'coming') use.incoming.push(lot.id)
        if (lot.overdue) uncertain = true
      }
      return { use, open }
    }

    const finished = take(order.item, order.qty - order.done)
    const left = up(finished.open)
    // Parents before children, so an item used in several places is added up before it is taken.
    const needs: Map<string, number>[] = []
    const want = (parent: string, qty: number, depth: number) => {
      for (const line of children.get(parent) ?? []) {
        const child = order.swap?.[line.child] ?? line.child
        const at = Math.max(level.get(child) ?? 0, depth + 1)
        const list = (needs[at] ??= new Map())
        list.set(child, tidy((list.get(child) ?? 0) + qty * line.qty * (1 + line.scrap)))
      }
    }
    if (left === 0) needs.length = 0
    else if (looped.has(order.item)) gaps.push({ kind: 'bom_loop', item: order.item })
    else if (!children.has(order.item)) gaps.push({ kind: 'no_bom', item: order.item })
    else want(order.item, left, level.get(order.item) ?? 0)
    for (let depth = 0; depth < needs.length; depth++) for (const [item, need] of needs[depth] ?? []) {
      const { use, open } = take(item, need)
      if (open > 0 && children.has(item)) {
        use.make = open
        want(item, open, depth)
      } else if (open > 0) {
        use.buy = open
        const lead = items.get(item)?.lead_days ?? null
        if (lead === null) gaps.push({ kind: 'no_lead', item })
        use.day = lead === null ? NEVER : Math.max(use.day, lead + 1)
      }
      // Another part taken in its place can be needed at two depths.
      const same = uses.get(item)
      uses.set(item, same ? { ...use, need: tidy(same.need + use.need), stock: tidy(same.stock + use.stock), coming: tidy(same.coming + use.coming), make: tidy(same.make + use.make), buy: tidy(same.buy + use.buy), incoming: [...same.incoming, ...use.incoming], day: Math.max(same.day, use.day) } : use)
      const total = material(item)
      total.need = tidy(total.need + need)
      total.stock = tidy(total.stock + use.stock)
      total.coming = tidy(total.coming + use.coming)
      total.short = tidy(total.short + use.buy)
    }
    // Children before parents: a part made here is ready after its own parts are.
    for (const use of [...uses.values()].filter((made) => made.make > 0).sort((a, b) => (level.get(b.item) ?? 0) - (level.get(a.item) ?? 0))) {
      use.day = Math.max(use.day, ...children.get(use.item)!.map((line) => (uses.get(order.swap?.[line.child] ?? line.child)?.day ?? 0) + (items.get(use.item)?.lead_days ?? 0)))
    }

    const direct = (children.get(order.item) ?? []).flatMap((line) => uses.get(order.swap?.[line.child] ?? line.child) ?? [])
    const ready = Math.max(0, ...direct.map((use) => use.day))
    const waiting = [...uses.values()].filter((use) => use.make === 0 && use.day > 0)
    const latest = Math.max(0, ...waiting.map((use) => use.day))

    // Nothing left to make: it is finished once the last of it is in the warehouse.
    if (left === 0) {
      const day = finished.use.day
      const gone = day === NEVER ? [{ kind: 'too_far' as const, item: order.item }] : []
      return { id: order.id, line: null, from_stock: order.qty - order.done, ready: dateAt(day), start: null, finish: dateAt(day), late: gone.length > 0 ? 0 : Math.max(0, day - Math.max(0, by(order.due))), waits_for: day > 0 ? [order.item] : [], days: [], parts: [], gaps: gone, uncertain }
    }

    const slot = gaps.length === 0 ? place(input.lines, room, full, order.item, left, ready) : null
    if (gaps.length === 0 && !slot) gaps.push({ kind: input.lines.some((line) => (line.rates[order.item] ?? 0) > 0) ? 'too_far' : 'no_rate', item: order.item })
    const start = slot ? dateAt(slot.days[0]!.day) : null
    if (start) {
      for (const use of uses.values()) {
        const total = material(use.item)
        if (use.buy > 0 && (total.needed_on === null || start < total.needed_on)) total.needed_on = start
      }
    }
    const finish = slot ? slot.days.at(-1)!.day : null
    return {
      id: order.id,
      line: slot?.line ?? null,
      from_stock: tidy(finished.use.stock + finished.use.coming),
      ready: dateAt(ready),
      start,
      finish: finish === null ? null : dateAt(finish),
      late: finish === null ? 0 : Math.max(0, finish - by(order.due)),
      waits_for: waiting.filter((use) => use.day === latest).map((use) => use.item),
      days: (slot?.days ?? []).map(({ day, qty }) => ({ date: workdays[day]!, qty })),
      parts: [...uses.values()].map(({ day, ...use }) => ({ ...use, usable_on: dateAt(day) })),
      gaps,
      uncertain,
    }
  })

  // What nobody took is free; the reserve is filled from it before anything is bought.
  const free = (item: string) => (lots.get(item) ?? []).reduce((sum, lot) => sum + lot.qty, 0)
  for (const { code, safety } of input.items) if (safety > free(code) && !children.has(code)) material(code)
  for (const total of materials.values()) {
    if (children.has(total.item)) continue
    const item = items.get(total.item)
    const lack = total.short + Math.max(0, (item?.safety ?? 0) - free(total.item))
    total.order = lack > 0 ? up(Math.max(lack, item?.min_order ?? 0)) : 0
    if (total.short > 0) total.substitutes = [...(substitutes.get(total.item) ?? [])].map((name) => ({ item: name, free: tidy(free(name)) })).filter((other) => other.free > 0)
  }
  return { orders: planned, materials: [...materials.values()].sort((a, b) => a.item.localeCompare(b.item)) }
}

/** The line that finishes first, on days in a row from `from`; takes the room it uses. */
function place(lines: Line[], room: Map<string, number[]>, full: Map<string, number[]>, item: string, qty: number, from: number) {
  let best: { line: string; days: { day: number; qty: number; share: number }[] } | null = null
  for (const line of lines) {
    const rate = line.rates[item] ?? 0
    if (rate <= 0) continue
    const days = run(room.get(line.id)!, full.get(line.id)!, qty, rate, line.changeover, from)
    if (days && (!best || days.at(-1)!.day < best.days.at(-1)!.day)) best = { line: line.id, days }
  }
  if (best) {
    const used = room.get(best.line)!
    for (const { day, share } of best.days) used[day] = tidy(used[day]! - share)
  }
  return best
}

function run(room: number[], full: number[], qty: number, rate: number, changeover: number, from: number) {
  for (let start = from; start < room.length; start++) {
    // A start needs time to set up and to make at least one piece.
    if (room[start]! < changeover + 1 / rate - 1e-9) continue
    const days: { day: number; qty: number; share: number }[] = []
    let left = qty
    for (let day = start; day < room.length; day++) {
      const setup = day === start ? changeover : 0
      const made = Math.min(left, Math.floor(tidy((room[day]! - setup) * rate)))
      // Once started it runs through: a day another order partly holds ends it only if the rest fits.
      if (day > start && room[day]! < full[day]! && made < left) break
      if (made <= 0) break
      left -= made
      days.push({ day, qty: made, share: left > 0 ? room[day]! : setup + made / rate })
      if (left <= 0) return days
    }
  }
  return null
}

/** How deep each item sits (the longest way down to it), and the items that end up inside themselves. */
function levels(children: Map<string, BomLine[]>) {
  const level = new Map<string, number>()
  const above = new Map<string, number>()
  for (const [parent, lines] of children) {
    if (!above.has(parent)) above.set(parent, 0)
    for (const { child } of lines) above.set(child, (above.get(child) ?? 0) + 1)
  }
  const open = [...above].filter(([, count]) => count === 0).map(([item]) => item)
  for (const item of open) level.set(item, 0)
  for (let item = open.pop(); item !== undefined; item = open.pop()) {
    for (const { child } of children.get(item) ?? []) {
      level.set(child, Math.max(level.get(child) ?? 0, level.get(item)! + 1))
      above.set(child, above.get(child)! - 1)
      if (above.get(child) === 0) open.push(child)
    }
  }
  // Whatever never reached zero is in a loop or below one; anything that uses it cannot be worked out.
  const looped = new Set([...above].filter(([, count]) => count > 0).map(([item]) => item))
  for (let grew = looped.size > 0; grew; ) {
    grew = false
    for (const [parent, lines] of children) {
      if (looped.has(parent) || !lines.some((line) => looped.has(line.child))) continue
      looped.add(parent)
      grew = true
    }
  }
  return { level, looped }
}

/** What a trial changes for the orders already promised, and what it adds to buy. `late` is null for an order that had a date and no longer has one. */
export function compare(now: Plan, trial: Plan): { delayed: { id: string; late: number | null; was: number }[]; buy: { item: string; more: number }[] } {
  const before = new Map(now.orders.map((order) => [order.id, order]))
  const ordered = new Map(now.materials.map((item) => [item.item, item.order]))
  return {
    delayed: trial.orders.flatMap((order): { id: string; late: number | null; was: number }[] => {
      const was = before.get(order.id)
      if (was?.finish && !order.finish) return [{ id: order.id, late: null, was: was.late }]
      return was && order.late > was.late ? [{ id: order.id, late: order.late, was: was.late }] : []
    }),
    buy: trial.materials.map((item) => ({ item: item.item, more: item.order - (ordered.get(item.item) ?? 0) })).filter((item) => item.more > 0),
  }
}
