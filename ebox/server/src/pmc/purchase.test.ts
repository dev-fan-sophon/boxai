import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-purchase-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SECRET_KEY = randomBytes(32).toString('base64')
const spaces = await import('../spaces.ts')
const box = await import('../box.ts')
const { findTemplate } = await import('../templates.ts')
const connections = await import('../connections.ts')
const { keepSnapshots, today } = await import('./factory.ts')
const { purchaseRequests, requestPurchase, settleRequest } = await import('./purchase.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'admin'): User => ({ id, username: `u${id}`, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } })
const settings = { url: 'https://erp.example.com/K3Cloud', account: 'A', user: 'U', app: 'P', source: '' }

function desk(workspace: number, system: 'kingdee' | 'u8' | 'sap_b1', source = `system:${system}`) {
  const user = person(1, workspace)
  const space = spaces.createSpace(user, { name: 'K' })
  box.decideBox(user, space, box.draftBox(space.id, findTemplate('production')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  const id = connections.saveConnection({ workspace_id: workspace, system, name: '', demo: false, settings, by_name: 'u1', secret: 's' })
  connections.setConnectionDesks(id, [space.id])
  keepSnapshots(space.id, source, 'u1', [
    { kind: 'orders', rows: [{ id: 'SO1', customer: 'An', item: 'FAN', name: '', qty: 100, done: 0, due: '2099-01-05' }] },
    { kind: 'bom', rows: [{ parent: 'FAN', parent_name: '', child: 'MOTOR', name: 'Mô tơ', qty: 1, scrap: 0, unit: '', substitutes: [] }] },
    { kind: 'stock', rows: [{ item: 'MOTOR', name: '', unit: '', qty: 40, inspecting: 0, blocked: 0 }] },
  ])
  return { user, space, id }
}
const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } })
const lines = [{ item: 'MOTOR', qty: 60, needed_on: today() }]
type Sent = { url: string; body: any }
/** Answers the login, and the request with `saved`. */
const kingdee = (sent: Sent[], saved: () => Response | Promise<Response>) => async (url: string, init?: RequestInit) => {
  if (url.includes('LoginBySign')) return json({ LoginResultType: 1, KDSVCSessionId: 'x' }, { 'Set-Cookie': 'a=b' })
  sent.push({ url, body: JSON.parse(String(init?.body)) })
  return saved()
}
const accepted = () => json({ Result: { ResponseStatus: { IsSuccess: true, SuccessEntitys: [{ Number: 'CGSQ001' }] } } })

test('nothing is written until an admin allows it, and only by a planner', async () => {
  const { user, space, id } = desk(50, 'kingdee')
  const sent: Sent[] = []
  await assert.rejects(requestPurchase(user, space, lines, kingdee(sent, accepted)), /not switched on/)
  connections.setWrites(id, { org: '100' })
  await assert.rejects(requestPurchase(person(9, 50, 'member'), space, lines, kingdee(sent, accepted)), { status: 403 })
  await assert.rejects(requestPurchase(user, space, [{ ...lines[0], item: 'OTHER' }], kingdee(sent, accepted)), /changed/)
  assert.equal(sent.length, 0)
  const made = await requestPurchase(user, space, lines, kingdee(sent, accepted))
  assert.deepEqual([made.state, made.number], ['done', 'CGSQ001'])
  const { formid, data } = sent[0]!.body
  assert.deepEqual([formid, data.IsAutoSubmitAndAudit, data.Model.FApplicationOrgId.FNumber], ['PUR_Requisition', false, '100'])
  assert.deepEqual(data.Model.FEntity.map((line: any) => [line.FMaterialId.FNumber, line.FReqQty, line.FArrivalDate]), [['MOTOR', 60, today()]])
})

test('without an answer it is not sent again until someone has looked', async () => {
  const { user, space, id } = desk(51, 'kingdee')
  connections.setWrites(id, { org: '100' })
  const sent: Sent[] = []
  const lost = kingdee(sent, () => Promise.reject(new Error('timeout')))
  assert.equal((await requestPurchase(user, space, lines, lost)).state, 'unknown')
  await assert.rejects(requestPurchase(user, space, lines, kingdee(sent, accepted)), /no answer yet/)
  assert.equal(sent.length, 1)
  settleRequest(user, space, purchaseRequests(space.id).requests[0]!.id, false)
  assert.equal((await requestPurchase(user, space, lines, kingdee(sent, accepted))).state, 'done')
  const refused = await requestPurchase(user, space, lines, kingdee(sent, () => json({ Result: { ResponseStatus: { IsSuccess: false, Errors: [{ Message: '物料已禁用' }] } } })))
  assert.deepEqual([refused.state, refused.error], ['failed', '物料已禁用'])
})

test('U8 and SAP get the request in their own form', async () => {
  const u8 = desk(52, 'u8')
  connections.setWrites(u8.id, { org: '' })
  const sent: Sent[] = []
  const made = await requestPurchase(u8.user, u8.space, lines, async (url, init) => {
    if (url.includes('system/token')) return json({ errcode: '0', token: { id: 't' } })
    sent.push({ url, body: JSON.parse(String(init?.body)) })
    return json({ errcode: '0', id: '77' })
  })
  assert.equal(made.number, '77')
  assert.equal(new URL(sent[0]!.url).searchParams.get('biz_id'), made.id)
  assert.deepEqual(sent[0]!.body.purchaserequisition.entry, [{ inventorycode: 'MOTOR', quantity: 60, requiredate: today() }])

  const sap = desk(53, 'sap_b1')
  connections.setWrites(sap.id, { org: '' })
  const other = await requestPurchase(sap.user, sap.space, lines, async (url, init) => {
    if (url.endsWith('/Login')) return json({}, { 'Set-Cookie': 'B1SESSION=1' })
    sent.push({ url, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ DocNum: 12 }), { status: 201 })
  })
  assert.equal(other.number, '12')
  assert.deepEqual(sent[1]!.body.DocumentLines, [{ ItemCode: 'MOTOR', Quantity: 60, RequiredDate: today() }])
})

test('lists from a spreadsheet do not go into an ERP under guessed codes', async () => {
  const { user, space, id } = desk(54, 'kingdee', 'kho.xlsx')
  connections.setWrites(id, { org: '100' })
  await assert.rejects(requestPurchase(user, space, lines, kingdee([], accepted)), /did not come from this ERP/)
})
