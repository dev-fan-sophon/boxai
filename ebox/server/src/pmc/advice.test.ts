import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-advice-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const spaces = await import('../spaces.ts')
const box = await import('../box.ts')
const roles = await import('../roles.ts')
const { findTemplate } = await import('../templates.ts')
const desk = await import('./desk.ts')
const { factoryOf, keepSnapshots, saveReport, today } = await import('./factory.ts')

type User = Parameters<typeof spaces.getSpace>[0]
type Lists = Parameters<typeof keepSnapshots>[3]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({ id, username: `u${id}`, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } })
const DAY = 86_400_000

/** One line making 100 fans a day from the parts given; dates are working days from today. */
function factory(workspace: number, input: { orders: [id: string, qty: number, due: number][]; motors: number; coming?: [id: string, qty: number, due: number][]; other?: number }) {
  const admin = person(1, workspace, 'admin')
  const space = spaces.createSpace(admin, { name: 'Kế hoạch' })
  box.decideBox(admin, space, box.draftBox(space.id, findTemplate('production')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  roles.setTeamRoles(workspace, [{ id: 'planner', label: 'Planner' }, { id: 'director', label: 'Director' }])
  roles.setMemberTeamRoles(workspace, 2, ['planner'])
  roles.setMemberTeamRoles(workspace, 3, ['director'])
  const lists: Lists = [
    { kind: 'orders', rows: [] },
    { kind: 'bom', rows: [{ parent: 'FAN', parent_name: '', child: 'MOTOR', name: '', qty: 1, scrap: 0, unit: '', substitutes: ['MOTOR-B'] }] },
    { kind: 'stock', rows: [{ item: 'MOTOR', name: '', unit: '', qty: input.motors, inspecting: 0, blocked: 0 }, { item: 'MOTOR-B', name: '', unit: '', qty: input.other ?? 0, inspecting: 0, blocked: 0 }] },
    { kind: 'capacity', rows: [{ line: 'A', item: 'FAN', name: '', per_day: 100 }] },
  ]
  keepSnapshots(space.id, 'a.xlsx', 'boss', lists, Date.now() - 1000)
  const at = (day: number) => factoryOf(space).input!.workdays[day]!
  keepSnapshots(space.id, 'a.xlsx', 'boss', [
    { kind: 'orders', rows: input.orders.map(([id, qty, due]) => ({ id, customer: id, item: 'FAN', name: '', qty, done: 0, due: at(due) })) },
    { kind: 'incoming', rows: (input.coming ?? []).map(([id, qty, due]) => ({ id, item: 'MOTOR', name: '', qty, unit: '', due: at(due), supplier: 'Slow' })) },
  ])
  return { space, at, planner: person(2, workspace), director: person(3, workspace) }
}

test('part of an order goes out on time and the rest follows, once the customer agrees', () => {
  const { space, planner, at } = factory(60, { orders: [['SO1', 1000, 4]], motors: 300, coming: [['PO1', 700, 8]] })
  const option = desk.deskView(planner, space).advice[0]!.options.find((item) => item.kind === 'split')!
  // 300 motors are here; a new date for the rest is worked out, not guessed.
  assert.equal(option.qty, 300)
  assert.equal(option.wanted, at(15))
  const move = desk.chooseOption(planner, space, { order: 'SO1', kind: 'split', target: 'SO1' })
  assert.equal(desk.deskView(planner, space).plan!.orders.length, 1, 'asking is not agreeing')
  desk.settle(planner, space, move.id, 'agreed')
  assert.deepEqual(desk.deskView(planner, space).plan!.orders.map((order) => [order.id, order.qty, order.late]), [['SO1', 300, 0], ['SO1 (2)', 700, 0]])
  // What the line makes for each part stays with it, and a newer list knows only the whole.
  saveReport(space.id, { id: 'split-1', line: 'A', order_id: 'SO1', item: 'FAN', date: today(), target: 100, qty: 100, reason: null, by_id: 4, by_name: 'An', made_at: Date.now() + 5000 })
  saveReport(space.id, { id: 'split-2', line: 'A', order_id: 'SO1 (2)', item: 'FAN', date: today(), target: 50, qty: 50, reason: null, by_id: 4, by_name: 'An', made_at: Date.now() + 5000 })
  assert.deepEqual(factoryOf(space).input!.orders.map((order) => [order.id, order.done]), [['SO1', 100], ['SO1 (2)', 50]])
})

test('an allowed substitute that is here saves the date, and a director decides on it', () => {
  const { space, planner, director } = factory(61, { orders: [['SO1', 200, 3], ['SO2', 100, 9]], motors: 0, coming: [['PO1', 300, 5]], other: 220 })
  const option = desk.deskView(planner, space).advice[0]!.options.find((item) => item.kind === 'substitute')!
  assert.deepEqual([option.target, option.wanted, option.result.late], ['MOTOR', 'MOTOR-B', 0])
  const choice = { order: 'SO1', kind: 'substitute', target: 'MOTOR', wanted: 'MOTOR-B' }
  assert.throws(() => desk.chooseOption(planner, space, choice), { status: 403 })
  desk.chooseOption(director, space, choice)
  const view = desk.deskView(planner, space)
  assert.equal(view.plan!.late_count, 0)
  assert.deepEqual(view.plan!.orders.map((order) => order.parts.map((part) => part.item)), [['MOTOR-B'], ['MOTOR']], 'only the order it was decided for')
})

test('a better turn of work is found on the whole plan and taken only while it helps', async () => {
  // The big order cannot be punctual any more; made first, by its date, it makes three small ones late too.
  const { space, planner, director } = factory(62, { orders: [['BIG', 1000, 3], ['S1', 100, 4], ['S2', 100, 4], ['S3', 100, 4]], motors: 5000 })
  assert.equal(desk.deskView(planner, space).plan!.late_count, 4)
  const trial = (await desk.findSequence(planner, space))!
  assert.ok(trial.days_after < trial.days_before)
  assert.equal(trial.ids.length, 4)
  assert.equal(desk.deskView(planner, space).plan!.late_count, 4, 'looking changes nothing')
  assert.throws(() => desk.takeSequence(director, space, trial.ids.slice(1)), { status: 409 })
  desk.takeSequence(director, space, trial.ids)
  assert.equal(desk.deskView(planner, space).plan!.late_count, trial.late_after)
  assert.throws(() => desk.takeSequence(director, space, trial.ids), { status: 409 })
})

test('a supplier who is often late is named while its delay would still hurt', () => {
  const { space, planner, at } = factory(63, { orders: [['SO1', 200, 5]], motors: 0, coming: [['PO9', 200, 2]] })
  assert.deepEqual(desk.deskView(planner, space).risks, [])
  // Three earlier purchases: promised, still open days after, then gone from the list.
  for (const [n, back] of [[1, 40], [2, 30], [3, 20]] as const) {
    const row = { id: `OLD${n}`, item: 'MOTOR', name: '', qty: 5, unit: '', due: today(Date.now() - back * DAY), supplier: 'Slow' }
    const now = { id: 'PO9', item: 'MOTOR', name: '', qty: 200, unit: '', due: at(2), supplier: 'Slow' }
    keepSnapshots(space.id, 'a.xlsx', 'boss', [{ kind: 'incoming', rows: [row, now] }], Date.now() - (back + 2) * DAY)
    keepSnapshots(space.id, 'a.xlsx', 'boss', [{ kind: 'incoming', rows: [now] }], Date.now() - (back - (n === 2 ? 0 : 7)) * DAY)
  }
  keepSnapshots(space.id, 'a.xlsx', 'boss', [{ kind: 'incoming', rows: [{ id: 'PO9', item: 'MOTOR', name: '', qty: 200, unit: '', due: at(2), supplier: 'Slow' }] }])
  const [risk] = desk.deskView(planner, space).risks
  assert.deepEqual([risk!.supplier, risk!.came, risk!.late], ['Slow', 3, 2])
  assert.deepEqual(risk!.hits.map((hit) => hit.id), ['SO1'])
  assert.equal(desk.deskView(planner, space).plan!.late_count, 0, 'a warning does not move the plan')
})

test('what keeps holding a line up is added up', () => {
  const { space, planner } = factory(64, { orders: [['SO1', 200, 5]], motors: 200 })
  const told = (n: number, reason: 'machine' | 'people' | null, qty: number) => saveReport(space.id, { id: `stop-${n}`, line: 'A', order_id: 'SO1', item: 'FAN', date: today(Date.now() - n * DAY), target: 100, qty, reason, by_id: 4, by_name: 'An', made_at: Date.now() - n * DAY })
  told(1, 'machine', 70)
  told(3, 'machine', 60)
  told(5, 'machine', 90)
  told(6, 'people', 95)
  told(7, null, 100)
  told(40, 'machine', 50)
  const { stops } = desk.deskView(planner, space)
  assert.deepEqual([stops.lost, stops.before], [85, 50])
  assert.deepEqual(stops.reasons.map((row) => [row.reason, row.lost, row.times]), [['machine', 80, 3], ['people', 5, 1]])
  assert.deepEqual(stops.repeats.map((row) => [row.line, row.reason, row.times]), [['A', 'machine', 3]])
})
