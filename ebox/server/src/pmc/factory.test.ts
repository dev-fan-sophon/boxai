import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-pmc-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { readSystem, SYSTEM_KINDS } = await import('./connectors.ts')
const { DEMO_CAPACITY, DEMO_SECRET, DEMO_SETTINGS, DEMO_VENDORS, demoErp } = await import('./demo-erp.ts')
const { addMove, answer, factoryOf, keepSnapshots, planOf, saveReport, today } = await import('./factory.ts')
const { readLists, readNumber } = await import('./sheets.ts')
const { workCalendar } = await import('../workdays.ts')

const calendar = workCalendar(70)
const silent = async () => '{}'
const csv = (text: string) => new TextEncoder().encode(text)

async function connected(id: string, vendor: (typeof DEMO_VENDORS)[number]) {
  const space = { id, workspace_id: 70 }
  const { rows } = await readSystem(vendor, DEMO_SETTINGS, DEMO_SECRET, demoErp(vendor, calendar))
  keepSnapshots(id, `demo:${vendor}`, 'boss', SYSTEM_KINDS.map((kind) => ({ kind, rows: rows[kind as keyof typeof rows]! })))
  return space
}
const planned = (space: { id: string; workspace_id: number }) => {
  const factory = factoryOf(space)
  const { plan, questions } = planOf(factory)
  return { factory, plan: plan!, questions, order: (id: string) => plan!.orders.find((order) => order.id === id)! }
}

test('Kingdee and U8 give the same plan, once a person says what a line makes a day', async () => {
  const results = []
  for (const vendor of DEMO_VENDORS) {
    const space = await connected(`erp-${vendor}`, vendor)
    assert.deepEqual(planned(space).questions.map((question) => question.key).sort(), ['rate:F200', 'rate:L100'])
    for (const { line, item, per_day } of DEMO_CAPACITY) answer(space, `rate:${item}`, { line, per_day }, 'boss')
    const { plan, questions, order } = planned(space)
    assert.deepEqual(questions, [])
    assert.deepEqual(plan.orders.filter((item) => item.late > 0).map((item) => [item.id, item.late, item.waits_for]), [['SO-1204', 1, ['P-MOTOR']]])
    assert.equal(order('SO-1202').late, 0)
    results.push(plan)
  }
  assert.deepEqual(results[0], results[1])
})

test('a wrong secret is refused as such by both systems', async () => {
  for (const vendor of DEMO_VENDORS) await assert.rejects(readSystem(vendor, DEMO_SETTINGS, 'wrong', demoErp(vendor, calendar)), { code: 'auth' })
})

test("a supplier's earlier date counts only after they agree", async () => {
  const space = await connected('moves', 'kingdee')
  for (const { line, item, per_day } of DEMO_CAPACITY) answer(space, `rate:${item}`, { line, per_day }, 'boss')
  const { factory } = planned(space)
  const motor = factory.input!.incoming.find((row) => row.item === 'P-MOTOR')!
  const earlier = factory.input!.workdays[6]!
  const move = { kind: 'supplier' as const, target: motor.id, party: motor.supplier, was: motor.due, wanted: earlier, helps: 'SO-1204', letter: '', rush: null, by_name: 'boss' }
  addMove(space.id, { ...move, state: 'asked' })
  assert.equal(planned(space).order('SO-1204').late, 1)
  addMove(space.id, { ...move, state: 'agreed' })
  assert.equal(planned(space).order('SO-1204').late, 0)
})

test('a report counts once, is corrected by a later one, and uses up parts', async () => {
  const space = await connected('reports', 'u8')
  for (const { line, item, per_day } of DEMO_CAPACITY) answer(space, `rate:${item}`, { line, per_day }, 'boss')
  const report = { line: 'A', order_id: 'SO-1201', item: 'L100', date: today(), target: 800, reason: null, by_id: 2, by_name: 'An' }
  const now = Date.now() + 1000
  saveReport(space.id, { ...report, id: 'r1', qty: 800, made_at: now })
  saveReport(space.id, { ...report, id: 'r1', qty: 800, made_at: now })
  saveReport(space.id, { ...report, id: 'r2', qty: 600, made_at: now + 1000 })
  saveReport(space.id, { ...report, id: 'r0', qty: 100, made_at: now - 500 })
  const { factory } = planned(space)
  assert.equal(factory.input!.orders.find((order) => order.id === 'SO-1201')!.done, 600)
  assert.equal(factory.input!.stock.find((row) => row.item === 'P-LED')!.usable, 2200)
  // Read again the same day, before the office booked the output: nothing reported is lost.
  const { rows } = await readSystem('u8', DEMO_SETTINGS, DEMO_SECRET, demoErp('u8', calendar))
  keepSnapshots(space.id, 'demo:u8', 'boss', SYSTEM_KINDS.map((kind) => ({ kind, rows: rows[kind as keyof typeof rows]! })), now + 5000)
  assert.equal(planned(space).factory.input!.orders.find((order) => order.id === 'SO-1201')!.done, 600)
})

test('sheets in three languages are recognised, and an unknown box size stops the plan until answered', async () => {
  const files = [
    ['orders.csv', 'Số đơn,Khách hàng,Mã hàng,Số lượng,Ngày giao\nSO1,Minh Phát,FAN,"1.500",31/12/2099\nTổng,,,1500,\n'],
    ['bom.csv', '产品编码,子件编码,子件名称,单台用量,损耗率,单位\nFAN,MOTOR,电机,1,2%,个\nFAN,WIRE,线,"0,125",,m\n'],
    ['stock.csv', 'Item code,On hand,Unit\nMOTOR,75,Box\nWIRE,40000,cm\n'],
  ] as const
  const space = { id: 'sheets', workspace_id: 70 }
  for (const [name, text] of files) {
    const lists = await readLists(csv(text), name, 1, silent)
    assert.equal(lists.length, 1)
    assert.equal(lists[0]!.kind, name.replace('.csv', ''))
    assert.deepEqual(lists[0]!.unreadable, [])
    keepSnapshots(space.id, name, 'boss', lists)
  }
  const before = planOf(factoryOf(space))
  assert.equal(before.plan, null)
  assert.deepEqual(before.questions.map((question) => [question.kind, question.blocking]), [['unit', true]])
  // A box of something no open order is made of asks nothing.
  keepSnapshots(space.id, 'stock2', 'boss', await readLists(csv('Item code,On hand,Unit\nMOTOR,75,Box\nWIRE,40000,cm\nGLUE,3,Drum\n'), 'stock.csv', 1, silent))
  keepSnapshots(space.id, 'items', 'boss', await readLists(csv('Item code,Name,Unit,Lead days\nGLUE,Glue,kg,3\n'), 'items.csv', 1, silent))
  assert.deepEqual(planOf(factoryOf(space)).questions.map((question) => question.item), ['MOTOR'])
  assert.throws(() => answer(space, before.questions[0]!.key, 0, 'boss'), /above zero/)
  answer(space, before.questions[0]!.key, 20, 'boss')
  const { input } = factoryOf(space)
  assert.deepEqual(input!.stock.slice(0, 2), [{ item: 'MOTOR', usable: 1500 }, { item: 'WIRE', usable: 400 }])
  assert.deepEqual(input!.bom.map((line) => [line.child, line.qty, line.scrap]), [['MOTOR', 1, 0.02], ['WIRE', 0.125, 0]])
  assert.equal(input!.orders[0]!.qty, 1500)
})

test('quantities as people write them', () => {
  const cases: [string, boolean, boolean, number | null][] = [['1.500', false, false, 1500], ['1.500', false, true, 1.5], ['1.500', true, false, 1.5], ['1,234.5', false, false, 1234.5], ['1.234,5', false, false, 1234.5], ['12 pcs', false, false, 12], ['abc', false, false, null]]
  for (const [text, stored, small, expected] of cases) assert.equal(readNumber(text, stored, small), expected, text)
})
