import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-desk-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const spaces = await import('../spaces.ts')
const box = await import('../box.ts')
const roles = await import('../roles.ts')
const { addSpaceFile } = await import('../space-files.ts')
const { findTemplate } = await import('../templates.ts')
const { clearDemo, connectionOf, connectSystem, syncSystem, usesDemo } = await import('./connection.ts')
const desk = await import('./desk.ts')
const { answer, today } = await import('./factory.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({ id, username: `u${id}`, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } })

/** A desk on the sample factory: 1 manages, 2 plans, 3 directs, 4 works on a line. */
async function factoryDesk(workspace: number, vendor: 'kingdee' | 'u8' = 'kingdee') {
  const admin = person(1, workspace, 'admin')
  const space = spaces.createSpace(admin, { name: 'Kế hoạch' })
  box.decideBox(admin, space, box.draftBox(space.id, findTemplate('production')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  roles.setTeamRoles(workspace, [{ id: 'planner', label: 'Planner' }, { id: 'director', label: 'Director' }])
  roles.setMemberTeamRoles(workspace, 2, ['planner'])
  roles.setMemberTeamRoles(workspace, 3, ['director'])
  await connectSystem(space, 'u1', { vendor, demo: true })
  return { space, admin, planner: person(2, workspace), director: person(3, workspace), worker: person(4, workspace) }
}
const forbidden = (error: { status: number }) => error.status === 403

test('the late order gets worked-out choices, and a refusal takes that choice away', async () => {
  const { space, planner, worker } = await factoryDesk(80)
  const [advice, ...others] = desk.deskView(planner, space).advice
  assert.equal(others.length, 0)
  assert.equal(advice!.order, 'SO-1204')
  const supplier = advice!.options.find((option) => option.kind === 'supplier')!
  assert.equal(supplier.recommended, true)
  assert.deepEqual([supplier.result.late, supplier.result.delayed], [0, []])
  assert.ok(supplier.wanted < supplier.was)
  assert.throws(() => desk.chooseOption(worker, space, { order: 'SO-1204', kind: 'supplier', target: supplier.target }), forbidden)

  const move = desk.chooseOption(planner, space, { order: 'SO-1204', kind: 'supplier', target: supplier.target, letter: 'x' })
  assert.equal(desk.deskView(planner, space).plan!.late_count, 1, 'asking is not agreeing')
  assert.equal(desk.deskView(planner, space).advice.length, 0, 'nothing more to decide while waiting')
  desk.settle(planner, space, move.id, 'refused')
  const after = desk.deskView(planner, space).advice[0]!
  assert.equal(after.options.some((option) => option.kind === 'supplier'), false)
  const customer = desk.chooseOption(planner, space, { order: 'SO-1204', kind: 'customer', target: 'SO-1204' })
  desk.settle(planner, space, customer.id, 'agreed')
  assert.equal(desk.deskView(planner, space).plan!.late_count, 0)
})

test('a rush order that delays others needs a director, and the rule takes that way off the table', async () => {
  const { space, planner, director } = await factoryDesk(81)
  const wanted = desk.deskView(planner, space).plan!.workdays[4]!
  const order = { item: '台灯', qty: 1600, wanted, customer: 'Hoà Bình' }
  // The rush order takes the boards another order counted on, and nobody has said how long new ones take.
  const blind = desk.tryRush(space, order).options
  assert.deepEqual(blind.map((option) => [option.turn, option.delayed.map((item) => [item.id, item.late]), option.unknown.map((part) => part.item)]), [['first', [['SO-1202', null]], ['P-LED']], ['last', [], ['P-LED']]])
  assert.equal(blind.some((option) => option.recommended), false)
  answer(space, 'lead:P-LED', 10, 'u2')
  const trial = desk.tryRush(space, order)
  const [first, last] = trial.options
  assert.ok(first!.delayed.length > 0)
  assert.deepEqual(last!.delayed, [])
  assert.ok(first!.finish! < last!.finish!)
  assert.equal(desk.deskView(planner, space).plan!.order_count, 4, 'trying saves nothing')
  assert.throws(() => desk.takeRush(planner, space, { ...order, turn: 'first' }), forbidden)
  assert.throws(() => desk.setRushRule(planner, space, true), forbidden)
  desk.setRushRule(director, space, true)
  assert.deepEqual(desk.tryRush(space, order).options.map((option) => option.turn), ['last'])
  const taken = desk.takeRush(planner, space, { ...order, turn: 'last' })
  const planned = desk.deskView(planner, space).plan!.orders.find((item) => item.id === taken.target)!
  assert.equal(planned.late, 0, 'the promised date is one the plan keeps')
  assert.equal(planned.finish, last!.finish)
})

test('changing days the lines already have takes a director; a line reports only its own work, once', async () => {
  const { space, planner, director, worker } = await factoryDesk(82, 'u8')
  assert.throws(() => desk.publish(worker, space), forbidden)
  const work = desk.publish(planner, space)
  assert.equal(desk.deskView(planner, space).next!.published, true)
  const wanted = desk.deskView(planner, space).plan!.workdays[2]!
  desk.takeRush(director, space, { item: 'L100', qty: 800, wanted, customer: 'Gấp', turn: 'first' })
  const { next } = desk.deskView(planner, space)
  if (next!.changed) {
    assert.throws(() => desk.publish(planner, space), forbidden)
    desk.publish(director, space)
  }
  // Only a working day has work to report.
  const mine = work.find((item) => item.date === today() && item.line === 'A')
  if (!mine) return
  const sent = { id: 'phone-0001', line: 'A', order_id: mine.order_id, date: mine.date, made_at: Date.now() }
  assert.throws(() => desk.report(worker, space, { ...sent, qty: mine.qty - 100 }), /held it up/)
  assert.throws(() => desk.report(worker, space, { ...sent, order_id: 'SO-1203', qty: 1 }), /not given/)
  desk.report(worker, space, { ...sent, qty: mine.qty - 100, reason: 'machine' })
  desk.report(worker, space, { ...sent, qty: mine.qty - 100, reason: 'machine' })
  const shown = desk.deskView(worker, space).today.work.find((item) => item.line === 'A' && item.order_id === mine.order_id)!
  assert.deepEqual([shown.report!.qty, shown.report!.reason], [mine.qty - 100, 'machine'])
})

test('the first real sheet takes the sample factory away, and it cannot come back over real lists', async () => {
  const { space, admin, planner, worker } = await factoryDesk(83)
  await syncSystem(space.id)
  assert.equal(connectionOf(space.id, true)!.last_error, null)
  desk.publish(planner, space)
  const file = await addSpaceFile(admin, space, new File(['Số đơn,Khách hàng,Mã hàng,Số lượng,Ngày giao\nSO1,An,FAN,100,31/12/2099\n'], 'don.csv', { type: 'text/csv' }), '')
  await assert.rejects(desk.importLists(worker, space, file.path), forbidden)
  await desk.importLists(planner, space, file.path, async () => '{}')
  const view = desk.deskView(planner, space)
  assert.deepEqual(view.lists.map((list) => [list.kind, list.count]), [['orders', 1]])
  assert.deepEqual(view.missing, ['bom', 'stock'])
  assert.equal(view.release, null)
  assert.equal(connectionOf(space.id, true), null)
  await assert.rejects(connectSystem(space, 'u1', { vendor: 'u8', demo: true }), /own lists/)
  assert.equal(usesDemo(space.id), false)
  clearDemo(space.id)
  assert.equal(desk.deskView(planner, space).lists.length, 1)
})
