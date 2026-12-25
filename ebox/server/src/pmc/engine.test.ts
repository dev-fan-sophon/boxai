import assert from 'node:assert/strict'
import { test } from 'node:test'

import { compare, makePlan } from './engine.ts'
import type { Item, Order, PlanInput } from './engine.ts'

// Monday 4 January 2027 on, no Saturdays. Every expected date below was worked out by hand on this calendar.
const workdays = ['04', '05', '06', '07', '08', '11', '12', '13', '14', '15', '18', '19', '20', '21', '22'].map((day) => `2027-01-${day}`)
const jan = (day: number) => `2027-01-${String(day).padStart(2, '0')}`
const item = (code: string, more: Partial<Item> = {}): Item => ({ code, name: code, unit: 'pcs', lead_days: 5, safety: 0, min_order: 0, ...more })
const use = (parent: string, child: string, qty = 1, scrap = 0, substitutes: string[] = []) => ({ parent, child, qty, scrap, substitutes })
const order = (id: string, product: string, qty: number, due: number, more: Partial<Order> = {}): Order => ({ id, customer: id, item: product, qty, done: 0, due: jan(due), turn: 'normal', ...more })
const line = (id: string, rates: Record<string, number>, more = {}) => ({ id, name: id, rates, changeover: 0, reported_today: false, ...more })

const factory = (): PlanInput => ({
  workdays,
  items: ['lamp', 'fan', 'base', 'led', 'motor', 'blade'].map((code) => item(code)),
  bom: [use('lamp', 'base'), use('lamp', 'led'), use('fan', 'motor'), use('fan', 'blade')],
  stock: [
    { item: 'base', usable: 6000 },
    { item: 'led', usable: 2800 },
    { item: 'motor', usable: 1500 },
    { item: 'blade', usable: 3000 },
  ],
  incoming: [
    { id: 'PO-led', item: 'led', qty: 2000, due: jan(5), supplier: 'S1' },
    { id: 'PO-motor', item: 'motor', qty: 1200, due: jan(13), supplier: 'S2' },
  ],
  orders: [order('minhphat', 'lamp', 2000, 8), order('sakura', 'lamp', 2400, 11), order('hanoi', 'fan', 1500, 11), order('nordic', 'fan', 1000, 14)],
  lines: [line('A', { lamp: 800 }), line('B', { fan: 500 })],
})
const find = (plan: ReturnType<typeof makePlan>, id: string) => plan.orders.find((item) => item.id === id)!

test('orders share a day, and one waits for the part that arrives last', () => {
  const plan = makePlan(factory())
  assert.deepEqual(find(plan, 'minhphat').days, [{ date: jan(4), qty: 800 }, { date: jan(5), qty: 800 }, { date: jan(6), qty: 400 }])
  assert.deepEqual(find(plan, 'sakura').days, [{ date: jan(6), qty: 400 }, { date: jan(7), qty: 800 }, { date: jan(8), qty: 800 }, { date: jan(11), qty: 400 }])
  assert.equal(find(plan, 'sakura').late, 0)
  const nordic = find(plan, 'nordic')
  // Motors arrive on the 13th, are inspected, and can be used on the 14th.
  assert.deepEqual([nordic.start, nordic.finish, nordic.late, nordic.waits_for], [jan(14), jan(15), 1, ['motor']])
  assert.deepEqual(nordic.parts.find((part) => part.item === 'motor'), { item: 'motor', need: 1000, stock: 0, coming: 1000, make: 0, buy: 0, usable_on: jan(14), incoming: ['PO-motor'] })
  assert.ok(plan.materials.every((material) => material.order === 0))
})

test('motors a day earlier make the late order punctual', () => {
  const input = factory()
  input.incoming[1]!.due = jan(12)
  assert.deepEqual([find(makePlan(input), 'nordic').finish, find(makePlan(input), 'nordic').late], [jan(14), 0])
})

test('a rush order made first delays another; made last it delays nobody', () => {
  const now = makePlan(factory())
  const rush = (turn: Order['turn']) => makePlan({ ...factory(), orders: [...factory().orders, order('rush', 'lamp', 1200, 11, { turn })] })
  // Running work is not pushed aside, so a rush order goes behind it.
  const first = makePlan({ ...factory(), orders: [...factory().orders.map((item) => (item.id === 'minhphat' ? { ...item, turn: 'running' as const } : item)), order('rush', 'lamp', 1200, 11, { turn: 'first' })] })
  assert.equal(find(first, 'rush').finish, jan(7))
  // Sakura now lacks 800 LED boards: ordered on the 4th, here on the 11th, usable on the 12th.
  assert.deepEqual(find(first, 'sakura').days.map((day) => day.date), [jan(12), jan(13), jan(14)])
  assert.deepEqual(compare(now, first), { delayed: [{ id: 'sakura', late: 3, was: 0 }], buy: [{ item: 'led', more: 800 }] })
  const last = rush('last')
  assert.deepEqual([find(last, 'rush').start, find(last, 'rush').finish], [jan(12), jan(13)])
  assert.deepEqual(compare(now, last), { delayed: [], buy: [{ item: 'led', more: 800 }] })
})

test('a waiting order leaves its line free for one whose parts are here', () => {
  const input = factory()
  input.stock.find((stock) => stock.item === 'motor')!.usable = 0
  input.bom.push(use('fan2', 'blade'))
  input.lines[1]!.rates.fan2 = 500
  input.orders = [order('waits', 'fan', 1000, 8), order('small', 'fan2', 500, 20)]
  assert.deepEqual([find(makePlan(input), 'waits').start, find(makePlan(input), 'small').finish], [jan(14), jan(4)])
})

test('parts of parts: stock first, scrap added, making time counted, shared parts added up', () => {
  const plan = makePlan({
    workdays,
    items: [item('desk'), item('drawer', { lead_days: 2 }), item('board', { lead_days: 3, min_order: 500, safety: 40 }), item('screw')],
    bom: [use('desk', 'drawer', 2), use('desk', 'board', 1), use('drawer', 'board', 0.5, 0.02), use('drawer', 'screw', 4)],
    stock: [{ item: 'drawer', usable: 100 }, { item: 'board', usable: 60 }, { item: 'screw', usable: 1000 }],
    incoming: [],
    orders: [order('o', 'desk', 100, 20)],
    lines: [line('A', { desk: 100 })],
  })
  const part = (code: string) => plan.orders[0]!.parts.find((item) => item.item === code)!
  assert.deepEqual([part('drawer').stock, part('drawer').make], [100, 100])
  // 100 for the desks and 100 × 0.5 × 1.02 = 51 for the drawers; 60 are here.
  assert.deepEqual([part('board').need, part('board').buy], [151, 91])
  assert.equal(part('screw').need, 400)
  // Boards arrive after 3 working days and are usable on day 4 (the 8th); drawers take 2 more.
  assert.deepEqual([plan.orders[0]!.start, plan.orders[0]!.waits_for], [jan(12), ['board']])
  const board = plan.materials.find((material) => material.item === 'board')!
  assert.deepEqual([board.short, board.order, board.needed_on], [91, 500, jan(12)])
})

test('the reserve is refilled without making an order late', () => {
  const input = factory()
  input.items = input.items.map((entry) => (entry.code === 'motor' ? { ...entry, safety: 600 } : entry))
  const plan = makePlan(input)
  assert.equal(find(plan, 'hanoi').finish, jan(6))
  // 2,700 motors less 2,500 used leaves 200 of the 600 kept back.
  assert.deepEqual(plan.materials.filter((material) => material.order > 0).map(({ item: code, short, order: qty }) => [code, short, qty]), [['motor', 0, 400]])
})

test('no date is given when something is unknown', () => {
  const gaps = (change: (input: PlanInput) => void, id = 'minhphat') => {
    const input = factory()
    change(input)
    const found = find(makePlan(input), id)
    assert.equal(found.finish, null)
    return found.gaps
  }
  assert.deepEqual(gaps((input) => (input.bom = input.bom.filter((entry) => entry.parent !== 'lamp'))), [{ kind: 'no_bom', item: 'lamp' }])
  assert.deepEqual(gaps((input) => (input.lines = [])), [{ kind: 'no_rate', item: 'lamp' }])
  assert.deepEqual(gaps((input) => (input.orders[0]!.qty = 20_000)), [{ kind: 'too_far', item: 'lamp' }])
  assert.deepEqual(gaps((input) => input.bom.push(use('led', 'chip'), use('chip', 'led'))), [{ kind: 'bom_loop', item: 'lamp' }])
  assert.deepEqual(
    gaps((input) => {
      input.items = input.items.map((entry) => (entry.code === 'motor' ? { ...entry, lead_days: null } : entry))
      input.incoming = []
    }, 'nordic'),
    [{ kind: 'no_lead', item: 'motor' }]
  )
})

test('an overdue purchase is counted on from tomorrow and marked', () => {
  const input = { ...factory(), workdays: workdays.slice(8) }
  input.incoming[0]!.due = jan(20)
  const nordic = find(makePlan(input), 'nordic')
  assert.deepEqual([nordic.uncertain, nordic.parts.find((part) => part.item === 'motor')!.usable_on], [true, jan(15)])
})

test('work already reported counts, and today has no room left after the report', () => {
  const input = factory()
  input.orders[0]!.done = 600
  input.lines[0]!.reported_today = true
  assert.deepEqual(find(makePlan(input), 'minhphat').days, [{ date: jan(5), qty: 800 }, { date: jan(6), qty: 600 }])
})

test('finished goods in the warehouse go to orders before anything is made', () => {
  const input = factory()
  input.stock.push({ item: 'lamp', usable: 2300 })
  const plan = makePlan(input)
  const first = find(plan, 'minhphat')
  assert.deepEqual([first.from_stock, first.days, first.finish, first.late], [2000, [], jan(4), 0])
  // 300 are left for the next order, which makes 2,100 from the first day.
  assert.deepEqual([find(plan, 'sakura').from_stock, find(plan, 'sakura').days[0]], [300, { date: jan(4), qty: 800 }])
})

test('two more hours a day bring a line forward', () => {
  const input = factory()
  input.lines[0]!.overtime = { until: jan(5), share: 0.25 }
  assert.deepEqual(find(makePlan(input), 'minhphat').days, [{ date: jan(4), qty: 1000 }, { date: jan(5), qty: 1000 }])
})

test('a short part names a substitute that is free', () => {
  const input = factory()
  input.incoming = []
  input.bom[2] = use('fan', 'motor', 1, 0, ['motor-b', 'motor-c'])
  input.stock.push({ item: 'motor-b', usable: 700 })
  assert.deepEqual(makePlan(input).materials.find((material) => material.item === 'motor')!.substitutes, [{ item: 'motor-b', free: 700 }])
})

test('300 orders over 5,000 items and three levels', () => {
  const parts = Array.from({ length: 4600 }, (_, index) => `p${index}`)
  const subs = Array.from({ length: 300 }, (_, index) => `s${index}`)
  const goods = Array.from({ length: 100 }, (_, index) => `g${index}`)
  const input: PlanInput = {
    workdays: Array.from({ length: 260 }, (_, index) => new Date(Date.UTC(2027, 0, 4 + index)).toISOString().slice(0, 10)),
    items: [...parts, ...subs, ...goods].map((code) => item(code)),
    bom: [...goods.flatMap((code, at) => Array.from({ length: 12 }, (_, index) => use(code, subs[(at * 7 + index) % 300]!))), ...subs.flatMap((code, at) => Array.from({ length: 15 }, (_, index) => use(code, parts[(at * 15 + index) % 4600]!, 2)))],
    stock: parts.map((code, index) => ({ item: code, usable: (index * 37) % 5000 })),
    incoming: [],
    orders: Array.from({ length: 300 }, (_, index) => order(`o${index}`, goods[index % 100]!, 100 + index, 15)),
    lines: Array.from({ length: 6 }, (_, index) => line(`L${index}`, Object.fromEntries(goods.map((code) => [code, 2000])))),
  }
  const plan = makePlan(input)
  assert.equal(plan.orders.length, 300)
  // Every part is taken from stock, bought, or nothing: the totals must meet.
  for (const material of plan.materials) assert.ok(Math.abs(material.need - material.stock - material.coming - material.short) < 1e-3 || subs.includes(material.item))
  for (const planned of plan.orders) assert.equal(planned.days.reduce((sum, day) => sum + day.qty, 0), input.orders.find((entry) => entry.id === planned.id)!.qty)
})
