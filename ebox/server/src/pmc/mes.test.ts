import assert from 'node:assert/strict'
import { test } from 'node:test'

process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { readOutput } = await import('./mes.ts')

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
const at = (time: string) => Date.parse(`${time}+07:00`)
type Sent = { url: string; headers: Headers; body: Record<string, any> }
/** A vendor that answers in its documented shape and remembers what it was asked. */
function vendor(answer: (sent: Sent) => unknown) {
  const sent: Sent[] = []
  const fetcher = async (url: string, init?: RequestInit) => {
    const one = { url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) }
    sent.push(one)
    return json(answer(one))
  }
  return { sent, fetcher }
}
const days = { from: '2026-12-24', to: '2026-12-25' }

const lake = (row: { time: string; process: string; qty: number; orders?: string[] }) => ({
  reportTime: at(row.time), mainMaterialCode: 'L100', mainMaterialName: '台灯', workOrderCode: 'WO-1', salesOrderCode: row.orders ?? ['SO-1201'], processName: row.process, equipments: [{ name: 'A 线' }], reportBaseAmount: { amount: row.qty },
})

test('Blacklake: every page is read, processes stay apart, and a day is Vietnam’s', async () => {
  const rows = [
    lake({ time: '2026-12-24T09:00:00', process: '组装', qty: 300 }),
    lake({ time: '2026-12-24T23:30:00', process: '包装', qty: 120 }),
    lake({ time: '2026-12-24T10:00:00', process: '包装', qty: 80, orders: ['SO-1202'] }),
    lake({ time: '2026-12-25T00:30:00', process: '包装', qty: 50 }),
  ]
  const { sent, fetcher } = vendor(({ url, body }) =>
    url.endsWith('_refreshToken') ? { code: 200, data: { token: 't-1' } } : { code: 200, data: { list: body.page === 1 ? rows.slice(0, 3) : rows.slice(3), total: 201 } }
  )
  const output = await readOutput('blacklake', { app: 'k', factory: '34133123' }, 's', days, fetcher)
  assert.deepEqual(output.map((row) => [row.date, row.process, row.qty, row.orders]), [
    ['2026-12-24', '组装', 300, ['SO-1201']],
    ['2026-12-24', '包装', 200, ['SO-1201', 'SO-1202']],
    ['2026-12-25', '包装', 50, ['SO-1201']],
  ])
  assert.deepEqual(sent[0]!.body, { appKey: 'k', appSecret: 's', factoryNumber: '34133123' })
  assert.equal(sent[1]!.headers.get('access_token'), 't-1')
  assert.deepEqual([sent[1]!.body.reportTimeFrom, sent[1]!.body.reportTimeTo], [at('2026-12-24T00:00:00'), at('2026-12-26T00:00:00')])
})

test('Xinheyun: rework is not new output', async () => {
  const row = { productCode: 'F200', productName: '风扇', workOrderNumber: 'WO-9', procedureName: '包装', jobBookingTime: at('2026-12-25T08:00:00') }
  const { sent, fetcher } = vendor(({ url }) =>
    url.endsWith('/token')
      ? { code: 0, data: { entity: { accessToken: 't-2' } } }
      : { code: 0, data: { list: [{ ...row, workOrderType: 'MANUFACTURE', quantity: 90 }, { ...row, workOrderType: 'REPAIR', quantity: 7 }], recordsTotal: 2 } }
  )
  const output = await readOutput('xinheyun', { app: 'k', factory: '' }, 's', days, fetcher)
  assert.deepEqual(output.map((item) => [item.item, item.work_order, item.qty]), [['F200', 'WO-9', 90]])
  assert.equal(sent[1]!.headers.get('authorization'), 'Bearer t-2')
})

test('a refused key, and an account without rights, are told apart', async () => {
  for (const system of ['blacklake', 'xinheyun'] as const) {
    const refused = vendor(() => ({ code: 401, message: 'no' }))
    await assert.rejects(readOutput(system, { app: 'k', factory: '1' }, 'bad', days, refused.fetcher), { code: 'auth' })
    const limited = vendor(({ url }) => (/token$/i.test(url) ? { code: system === 'blacklake' ? 200 : 0, data: { token: 't', entity: { accessToken: 't' } } } : { code: 403, message: 'no' }))
    await assert.rejects(readOutput(system, { app: 'k', factory: '1' }, 's', days, limited.fetcher), { code: 'rights' })
  }
})
