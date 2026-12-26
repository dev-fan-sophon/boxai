import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-output-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SECRET_KEY = randomBytes(32).toString('base64')
const spaces = await import('../spaces.ts')
const box = await import('../box.ts')
const { findTemplate } = await import('../templates.ts')
const connections = await import('../connections.ts')
const { connectionOf, connectSample, detachSystem, mesConnectionOf, saveSystem, setSystemDesks, syncConnection } = await import('./connection.ts')
const { answer, factoryOf, keepSnapshots, planOf, saveReport, today } = await import('./factory.ts')
const { keepOutput } = await import('./output.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const admin = (workspace: number): User => ({ id: 1, username: 'u1', role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role: 'admin' } })
function desk(workspace: number) {
  const space = spaces.createSpace(admin(workspace), { name: 'Kế hoạch' })
  box.decideBox(admin(workspace), space, box.draftBox(space.id, findTemplate('production')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  return space
}
const order = (space: { id: string; workspace_id: number }, id: string) => factoryOf(space).input!.orders.find((item) => item.id === id)
/** A MES given to the desk without a server behind it. */
function mes(space: { id: string; workspace_id: number }) {
  const id = connections.saveConnection({ workspace_id: space.workspace_id, system: 'xinheyun', name: '', demo: false, settings: {}, by_name: 'u1', secret: '' })
  connections.setConnectionDesks(id, [space.id])
  return id
}
const made = (qty: number, more: Partial<Parameters<typeof keepOutput>[2][number]> = {}) => ({ date: today(), item: 'FAN', name: '', work_order: 'WO', orders: [], process: 'pack', equipment: '', qty, ...more })
function lists(space: { id: string }, source: string, at = Date.now()) {
  keepSnapshots(space.id, source, 'boss', [
    { kind: 'orders', rows: [{ id: 'SO1', customer: 'An', item: 'FAN', name: '', qty: 100, done: 0, due: '2099-01-05' }, { id: 'SO2', customer: 'Ba', item: 'FAN', name: '', qty: 100, done: 0, due: '2099-01-09' }] },
    { kind: 'bom', rows: [{ parent: 'FAN', parent_name: '', child: 'MOTOR', name: '', qty: 1, scrap: 0, unit: '', substitutes: [] }] },
    { kind: 'stock', rows: [{ item: 'MOTOR', name: '', unit: '', qty: 500, inspecting: 0, blocked: 0 }] },
    { kind: 'capacity', rows: [{ line: 'A', item: 'FAN', name: '', per_day: 400 }] },
  ], at)
}

test('only the last process counts, once a person says which it is', async () => {
  const space = desk(90)
  await assert.rejects(connectSample(space, 'u1', 'blacklake'), /own lists/)
  await connectSample(space, 'u1', 'kingdee')
  await connectSample(space, 'u1', 'blacklake')
  assert.equal(mesConnectionOf(space.id)!.demo, true)
  assert.equal(order(space, 'SO-1201')!.done, 0)
  const asked = planOf(factoryOf(space)).questions.filter((question) => question.kind === 'process')
  assert.deepEqual(asked.map((question) => question.item).sort(), ['F200', 'L100'])
  assert.throws(() => answer(space, asked[0]!.key, 'nothing', 'boss'), /choose/)
  answer(space, asked.find((question) => question.item === 'L100')!.key, '包装', 'boss')
  assert.equal(order(space, 'SO-1201')!.done, 380)
  assert.equal(order(space, 'SO-1203')!.done, 300, 'one answer serves every product that passes that process')
  detachSystem(space.id, 'erp')
  assert.deepEqual([connectionOf(space.id), mesConnectionOf(space.id), connections.teamConnections(90).length], [null, null, 0])
})

test('the same pieces reported by the line and the machine count once', () => {
  const space = desk(91)
  lists(space, 'a.xlsx', Date.now() - 3_600_000)
  const id = mes(space)
  const span = { from: today(), to: today() }
  saveReport(space.id, { id: 'r1', line: 'A', order_id: 'SO1', item: 'FAN', date: today(), target: 100, qty: 80, reason: null, by_id: 2, by_name: 'An', made_at: Date.now() })
  keepOutput(id, span, [made(60)], '2000-01-01')
  assert.equal(order(space, 'SO1')!.done, 80, 'the machine is behind the person')
  keepOutput(id, span, [made(130)], '2000-01-01')
  assert.deepEqual([order(space, 'SO1'), order(space, 'SO2')!.done], [undefined, 30], 'the first order is full and the rest goes to the next')
  assert.equal(factoryOf(space).input!.stock[0]!.usable, 370)
  keepOutput(id, span, [made(130, { orders: ['SO2'] })], '2000-01-01')
  assert.deepEqual([order(space, 'SO1')!.done, order(space, 'SO2')], [0, undefined], 'what names its order goes there')
})

test('what the machine counted today takes its share of today', () => {
  const space = desk(92)
  lists(space, 'a.xlsx', Date.now() - 3_600_000)
  keepOutput(mes(space), { from: today(), to: today() }, [made(100)], '2000-01-01')
  assert.equal(factoryOf(space).input!.lines[0]!.used_today, 0.25)
})

test('shipped pieces are among those reported, not on top of them', () => {
  const space = desk(93)
  lists(space, 'system:kingdee')
  const yesterday = today(Date.now() - 86_400_000)
  saveReport(space.id, { id: 'r9', line: 'A', order_id: 'SO1', item: 'FAN', date: yesterday, target: 60, qty: 60, reason: null, by_id: 2, by_name: 'An', made_at: Date.now() - 86_400_000 })
  keepSnapshots(space.id, 'system:kingdee', 'boss', [{ kind: 'orders', rows: [{ id: 'SO1', customer: 'An', item: 'FAN', name: '', qty: 100, done: 50, due: '2099-01-05' }] }])
  assert.equal(order(space, 'SO1')!.done, 60)
})

test('one reading fills every desk it is given to, and a desk reads from one ERP', async () => {
  const [first, second] = [desk(94), desk(94)]
  const misa = async (url: string) =>
    new Response(JSON.stringify({ Success: true, Data: JSON.stringify(url.endsWith('/connect') ? { access_token: 't' } : url.endsWith('get_dictionary') ? [{ inventory_item_code: 'MOTOR', inventory_item_name: 'Mô tơ', unit_name: 'Cái' }] : [{ inventory_item_code: 'MOTOR', quantity_balance: 12 }]) }))
  await connectSample(first, 'u1', 'u8')
  const id = await saveSystem(94, { id: 1, username: 'u1' }, { system: 'misa', account: 'co', app: 'a', secret: 's' }, misa)
  await setSystemDesks(id, [first.id, second.id], misa)
  for (const space of [first, second]) {
    assert.equal(connectionOf(space.id)!.vendor, 'misa')
    assert.deepEqual(Object.keys(factoryOf(space).lists).sort(), ['items', 'stock'], 'nothing made up stays beside it')
  }
  assert.equal(connections.teamConnections(94).length, 1)
  await assert.rejects(saveSystem(94, { id: 1, username: 'u1' }, { id, system: 'misa', account: 'other', app: 'a' }, misa), /secret/)
  await assert.rejects(saveSystem(95, { id: 1, username: 'u1' }, { id, system: 'misa', account: 'co', app: 'a' }, misa), /not found/)
  await syncConnection(id, async () => new Response('', { status: 401 }))
  assert.equal(connectionOf(second.id)!.last_error, 'auth')
  assert.ok(connectionOf(second.id)!.last_sync)
})
