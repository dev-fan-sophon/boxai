import assert from 'node:assert/strict'
import { test } from 'node:test'

process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { readSystem } = await import('./connectors.ts')

const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
const settings = { url: 'https://erp.example.com', account: 'FACTORY', user: 'ebox', app: 'app-1', source: '' }

test('Odoo: boxes become pieces, a variant’s own parts list wins, and dates are Vietnam’s', async () => {
  const models: Record<string, Record<string, unknown>[]> = {
    'uom.uom': [{ id: 1, factor: 1 }, { id: 2, factor: 12 }],
    'product.product': [
      { id: 10, default_code: 'FAN', name: 'Quạt đỏ', uom_id: [1, 'Units'], product_tmpl_id: [100, 'Quạt'] },
      { id: 11, default_code: 'FAN', name: 'Quạt xanh', uom_id: [1, 'Units'], product_tmpl_id: [100, 'Quạt'] },
      { id: 20, default_code: 'MOTOR', name: 'Mô tơ', uom_id: [1, 'Units'], product_tmpl_id: [200, 'Mô tơ'] },
      { id: 21, default_code: false, name: 'Ốc', uom_id: [1, 'Units'], product_tmpl_id: [201, 'Ốc'] },
    ],
    'sale.order': [{ id: 1, commitment_date: '2026-12-30 18:00:00', expected_date: '2026-12-28 05:00:00' }, { id: 2, commitment_date: false, expected_date: '2027-01-04 05:00:00' }],
    'sale.order.line': [
      { id: 5, order_id: [1, 'S00001'], order_partner_id: [7, 'Minh Phát'], product_id: [10, 'FAN'], product_uom_id: [2, 'Dozen'], product_uom_qty: 10, qty_delivered: 2 },
      { id: 6, order_id: [1, 'S00001'], order_partner_id: [7, 'Minh Phát'], product_id: [11, 'FAN'], product_uom_id: [1, 'Units'], product_uom_qty: 50, qty_delivered: 50 },
      { id: 7, order_id: [2, 'S00002'], order_partner_id: [8, 'Sakura'], product_id: [11, 'FAN'], product_uom_id: [1, 'Units'], product_uom_qty: 30, qty_delivered: 0 },
    ],
    'purchase.order.line': [{ id: 3, order_id: [4, 'P00004'], partner_id: [9, 'Hải Phòng'], product_id: [20, 'MOTOR'], product_uom_id: [2, 'Dozen'], product_qty: 5, qty_received: 1, date_planned: '2026-12-29 01:00:00' }],
    'stock.quant': [{ id: 1, product_id: [20, 'MOTOR'], quantity: 40 }],
    'mrp.bom': [
      { id: 1, product_tmpl_id: [100, 'Quạt'], product_id: false, product_qty: 1, product_uom_id: [2, 'Dozen'] },
      { id: 2, product_tmpl_id: [100, 'Quạt'], product_id: [11, 'FAN'], product_qty: 1, product_uom_id: [1, 'Units'] },
    ],
    'mrp.bom.line': [
      { id: 1, bom_id: [1, 'b'], product_id: [20, 'MOTOR'], product_qty: 1, product_uom_id: [2, 'Dozen'], bom_product_template_attribute_value_ids: [] },
      { id: 2, bom_id: [1, 'b'], product_id: [21, 'Ốc'], product_qty: 48, product_uom_id: [1, 'Units'], bom_product_template_attribute_value_ids: [3] },
      { id: 3, bom_id: [2, 'b'], product_id: [20, 'MOTOR'], product_qty: 2, product_uom_id: [1, 'Units'], bom_product_template_attribute_value_ids: [] },
    ],
    'product.supplierinfo': [{ id: 1, product_tmpl_id: [200, 'Mô tơ'], product_id: false, delay: 14, min_qty: 100 }, { id: 2, product_tmpl_id: [201, 'Ốc'], product_id: false, delay: 1, min_qty: 0 }],
  }
  const seen: string[] = []
  const { rows, skipped } = await readSystem('odoo', settings, 'key', async (url, init) => {
    const headers = new Headers(init?.headers)
    seen.push(`${headers.get('authorization')} ${headers.get('x-odoo-database')}`)
    const [, model] = /\/json\/2\/([\w.]+)\/search_read$/.exec(url)!
    const { offset, limit } = JSON.parse(String(init?.body))
    return json(models[model!]!.slice(offset, offset + limit))
  })
  assert.deepEqual([...new Set(seen)], ['bearer key FACTORY'])
  assert.deepEqual(rows.orders!.map((row) => [row.id, row.item, row.qty, row.done, row.due]), [['S00001/5', 'FAN#10', 120, 24, '2026-12-31'], ['S00002', 'FAN#11', 30, 0, '2027-01-04']])
  assert.deepEqual(rows.incoming!.map((row) => [row.id, row.qty, row.due]), [['P00004', 48, '2026-12-29']])
  assert.deepEqual(rows.bom!.map((row) => [row.parent, row.child, row.qty]), [['FAN#10', 'MOTOR', 1], ['FAN#11', 'MOTOR', 2]])
  assert.deepEqual(skipped, ['FAN#10'], 'a part for some variants only is said, not guessed')
  assert.deepEqual(rows.items!.map((row) => [row.item, row.lead_days, row.min_order]), [['FAN#10', null, 0], ['FAN#11', null, 0], ['MOTOR', 14, 100], ['#21', null, 0]])
})

const sap = (line: Record<string, unknown>, next = '') => async (url: string, init?: RequestInit) => {
  if (url.endsWith('/Login')) return json({}, { 'Set-Cookie': 'B1SESSION=abc; HttpOnly' })
  assert.equal(new Headers(init?.headers).get('cookie'), 'B1SESSION=abc')
  const at = new URL(url)
  const entity = at.pathname.split('/').at(-1)!
  const document = (id: number) => ({ DocEntry: id, DocNum: id, CardName: 'Sakura', DocDueDate: '2027-01-05T00:00:00Z', DocumentLines: [{ LineNum: 0, ItemCode: 'FAN', ItemDescription: 'Quạt', LineStatus: 'bost_Open', ...line }] })
  if (entity === 'Orders') return at.searchParams.has('$skip') ? json({ value: [document(2)] }) : json({ value: [document(1)], '@odata.nextLink': next || 'Orders?$skip=1' })
  if (entity === 'Items') return json({ value: [{ ItemCode: 'MOTOR', ItemName: 'Mô tơ', InventoryUOM: 'pcs', QuantityOnStock: 9, LeadTime: 0 }] })
  if (entity === 'ProductTrees') return json({ value: [{ TreeCode: 'FAN', Quantity: 10, ProductTreeLines: [{ ItemCode: 'MOTOR', Quantity: 20, ItemType: 'pit_Item' }] }] })
  return json({ value: [] })
}

test('SAP Business One: every page is read with the session, and it stays with its own server', async () => {
  const { rows } = await readSystem('sap_b1', settings, 'pw', sap({ RemainingOpenInventoryQuantity: 70 }))
  assert.deepEqual(rows.orders!.map((row) => [row.id, row.qty, row.due]), [['1', 70, '2027-01-05'], ['2', 70, '2027-01-05']])
  assert.deepEqual(rows.bom!.map((row) => [row.parent, row.child, row.qty, row.unit]), [['FAN', 'MOTOR', 2, 'pcs']])
  assert.equal(rows.items![0]!.lead_days, null)
  await assert.rejects(readSystem('sap_b1', settings, 'pw', sap({ RemainingOpenInventoryQuantity: 70 }, 'https://other.example.com/Orders?$skip=1')), { code: 'failed' })
})

test('SAP Business One: a version that does not say what is left stops, instead of showing no orders', async () => {
  await assert.rejects(readSystem('sap_b1', settings, 'pw', sap({ Quantity: 70 })), { code: 'failed' })
})

test('MISA gives stock and items, and says nothing of orders', async () => {
  const { rows } = await readSystem('misa', settings, 'code', async (url, init) => {
    if (url.endsWith('/connect')) return json({ Success: true, Data: JSON.stringify({ access_token: 't' }) })
    assert.equal(new Headers(init?.headers).get('x-misa-accesstoken'), 't')
    return url.endsWith('get_dictionary')
      ? json({ Success: true, Data: JSON.stringify([{ inventory_item_code: 'MOTOR', inventory_item_name: 'Mô tơ', unit_name: 'Cái' }]) })
      : json({ Success: true, Data: JSON.stringify([{ inventory_item_code: 'MOTOR', inventory_item_name: 'Mô tơ', quantity_balance: 12 }]) })
  })
  assert.deepEqual(Object.keys(rows).sort(), ['items', 'stock'])
  assert.deepEqual(rows.stock![0], { item: 'MOTOR', name: 'Mô tơ', unit: 'Cái', qty: 12, inspecting: 0, blocked: 0 })
})

test('a refused key is told apart from an address that is not this system', async () => {
  for (const vendor of ['odoo', 'sap_b1'] as const) await assert.rejects(readSystem(vendor, settings, 'bad', async () => json({}, {}, 401)), { code: 'auth' })
  await assert.rejects(readSystem('misa', settings, 'bad', async () => json({ Success: false, ErrorCode: 'x' })), { code: 'auth' })
  await assert.rejects(readSystem('odoo', settings, 'key', async () => new Response('<html>')), { code: 'address' })
})
