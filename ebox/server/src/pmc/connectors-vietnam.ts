import { call, ConnectProblem, day, number, text } from './connectors.ts'
import type { Fetch, Reading, Settings } from './connectors.ts'
import type { BomRow } from './sheets.ts'

/**
 * ERP systems common in Vietnam besides Kingdee and Yonyou, read only: SAP
 * Business One through its Service Layer, Odoo through its JSON-2 interface,
 * and MISA AMIS Accounting through its Open API, which gives stock and items
 * but no orders or parts lists.
 */

const MAX_PAGES = 400
type Row = Record<string, unknown>
const record = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {})
const rowsIn = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : [])

// ---------------------------------------------------------------------------
// SAP Business One

/** `account` is the company database, the secret its user's password. */
export async function sapSession(settings: Settings, secret: string, fetcher: Fetch): Promise<{ base: string; cookie: string }> {
  const base = `${settings.url.replace(/\/+$/, '')}/b1s/v2/`
  const login = await call(fetcher, `${base}Login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ CompanyDB: settings.account, UserName: settings.user, Password: secret }),
  })
  const cookie = login.response.headers.getSetCookie().map((item) => item.split(';')[0]).join('; ')
  if (!cookie) throw new ConnectProblem('auth', 'the system refused the account')
  return { base, cookie }
}

export async function readSapB1(settings: Settings, secret: string, fetcher: Fetch): Promise<Reading> {
  const { base, cookie } = await sapSession(settings, secret, fetcher)

  const list = async (entity: string, query: Record<string, string>): Promise<Row[]> => {
    const rows: Row[] = []
    let next = `${base}${entity}?${Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
    for (let page = 0; page < MAX_PAGES; page++) {
      const { body } = await call(fetcher, next, { method: 'GET', headers: { Cookie: cookie, Prefer: 'odata.maxpagesize=500' } })
      const answer = record(body)
      if (!Array.isArray(answer.value)) throw new ConnectProblem('rights', `${entity} could not be read`)
      rows.push(...rowsIn(answer.value))
      const link = text(answer['@odata.nextLink'])
      if (!link) return rows
      const url = new URL(link, base)
      // The session cookie goes nowhere but the system it came from.
      if (url.origin !== new URL(base).origin) throw new ConnectProblem('failed', 'the next page is on another server')
      next = url.href
    }
    throw new ConnectProblem('failed', `${entity} has too many rows`)
  }

  const open = "DocumentStatus eq 'bost_Open' and Cancelled eq 'tNO'"
  const documents = (entity: string) => list(entity, { $select: 'DocEntry,DocNum,CardName,DocDueDate,DocumentLines', $filter: open, $orderby: 'DocEntry' })
  // Taken as nothing left, a missing field would make every order disappear.
  const leftOf = (line: Row) => {
    const left = line.RemainingOpenInventoryQuantity ?? line.RemainingOpenQuantity
    if (left === undefined || left === null) throw new ConnectProblem('failed', 'this version does not say what is still open')
    return number(left)
  }
  /** What is still open of each line, counted in the unit the stock is kept in. */
  const openLines = (heads: Row[]) =>
    heads.flatMap((head) => {
      const lines = rowsIn(head.DocumentLines)
      return lines
        .filter((line) => text(line.LineStatus) !== 'bost_Close' && text(line.ItemCode))
        .map((line) => ({
          id: lines.length > 1 ? `${text(head.DocNum)}/${number(line.LineNum) + 1}` : text(head.DocNum),
          party: text(head.CardName),
          item: text(line.ItemCode),
          name: text(line.ItemDescription),
          qty: leftOf(line),
          due: day(line.ShipDate) || day(head.DocDueDate),
        }))
    })
  const orders = openLines(await documents('Orders'))
  const incoming = openLines(await documents('PurchaseOrders'))
  const trees = await list('ProductTrees', { $select: 'TreeCode,ProductDescription,Quantity,ProductTreeLines', $filter: "TreeType eq 'iProductionTree'", $orderby: 'TreeCode' })
  const items = await list('Items', { $select: 'ItemCode,ItemName,InventoryUOM,QuantityOnStock,LeadTime,MinInventory,MinOrderQuantity', $filter: "InventoryItem eq 'tYES' and Valid eq 'tYES'", $orderby: 'ItemCode' })
  const known = new Map(items.map((item) => [text(item.ItemCode), item]))

  return {
    rows: {
      // Only what is left is read, so nothing of it counts as done.
      orders: orders.map(({ party, ...line }) => ({ ...line, customer: party, done: 0 })),
      incoming: incoming.map(({ party, ...line }) => ({ ...line, supplier: party, unit: text(known.get(line.item)?.InventoryUOM) })),
      bom: trees.flatMap((tree) =>
        rowsIn(tree.ProductTreeLines)
          // Labour and text lines are not parts.
          .filter((line) => text(line.ItemCode) && ['', 'pit_Item'].includes(text(line.ItemType)))
          .map((line) => ({
            parent: text(tree.TreeCode),
            parent_name: text(tree.ProductDescription),
            child: text(line.ItemCode),
            name: text(line.ItemName) || text(known.get(text(line.ItemCode))?.ItemName),
            qty: number(line.Quantity) / (number(tree.Quantity) || 1),
            scrap: 0,
            unit: text(known.get(text(line.ItemCode))?.InventoryUOM),
            substitutes: [],
          }))
      ),
      stock: items.map((item) => ({ item: text(item.ItemCode), name: text(item.ItemName), unit: text(item.InventoryUOM), qty: number(item.QuantityOnStock), inspecting: 0, blocked: 0 })),
      // A lead time nobody filled in is 0 there; it is asked for rather than taken as "today".
      items: items.map((item) => ({ item: text(item.ItemCode), name: text(item.ItemName), unit: text(item.InventoryUOM), lead_days: number(item.LeadTime) || null, safety: number(item.MinInventory), min_order: number(item.MinOrderQuantity) })),
    },
    skipped: [],
  }
}

// ---------------------------------------------------------------------------
// MISA AMIS Accounting

const MISA = 'https://actapp.misa.vn'

/** `app` is the ID MISA gives an application, `account` the name the company chose for it, the secret its access code. */
export async function readMisa(settings: Settings, secret: string, fetcher: Fetch): Promise<Reading> {
  const post = async (path: string, body: Row, headers: Record<string, string> = {}): Promise<unknown> => {
    const answer = record((await call(fetcher, `${MISA}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })).body)
    const signing = path.endsWith('/connect')
    if (answer.Success !== true) throw new ConnectProblem(signing ? 'auth' : 'rights', text(answer.ErrorCode) || 'the query failed')
    if (typeof answer.Data !== 'string') return answer.Data
    try {
      return JSON.parse(answer.Data)
    } catch {
      throw new ConnectProblem('address', 'the answer was not from this system')
    }
  }
  const token = text(record(await post('api/oauth/actopen/connect', { app_id: settings.app, access_code: secret, org_company_code: settings.account })).access_token)
  if (!token) throw new ConnectProblem('auth', 'the system refused the account')
  const take = 100
  const list = async (path: string, query: Row): Promise<Row[]> => {
    const rows: Row[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const found = rowsIn(await post(`apir/sync/actopen/${path}`, { app_id: settings.app, branch_id: null, skip: page * take, take, last_sync_time: null, ...query }, { 'X-MISA-AccessToken': token }))
      rows.push(...found)
      if (found.length < take) return rows
    }
    throw new ConnectProblem('failed', `${path} has too many rows`)
  }
  const items = (await list('get_dictionary', { data_type: 2 })).filter((item) => item.inactive !== true && text(item.inventory_item_code))
  const unit = new Map(items.map((item) => [text(item.inventory_item_code), text(item.unit_name)]))
  const balances = await list('get_list_inventory_balance', { org_company_code: settings.account, stock_id: null })
  return {
    rows: {
      stock: balances
        .filter((row) => text(row.inventory_item_code))
        .map((row) => ({ item: text(row.inventory_item_code), name: text(row.inventory_item_name), unit: unit.get(text(row.inventory_item_code)) ?? '', qty: number(row.quantity_balance), inspecting: 0, blocked: 0 })),
      items: items.map((item) => ({ item: text(item.inventory_item_code), name: text(item.inventory_item_name), unit: text(item.unit_name), lead_days: null, safety: number(item.minimum_stock), min_order: 0 })),
    },
    skipped: [],
  }
}

// ---------------------------------------------------------------------------
// Odoo 19 and later, through its JSON-2 interface

/** `account` names the database where one server holds several; the secret is an API key of a user who may read sales, purchases, stock, and manufacturing. */
export async function readOdoo(settings: Settings, secret: string, fetcher: Fetch): Promise<Reading> {
  const size = 1000
  const list = async (model: string, domain: unknown[], fields: string[], order = 'id'): Promise<Row[]> => {
    const rows: Row[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const { body } = await call(fetcher, `${settings.url.replace(/\/+$/, '')}/json/2/${model}/search_read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `bearer ${secret}`, ...(settings.account ? { 'X-Odoo-Database': settings.account } : {}) },
        body: JSON.stringify({ domain, fields, order, limit: size, offset: page * size }),
      })
      if (!Array.isArray(body)) throw new ConnectProblem('rights', `${model} could not be read`)
      rows.push(...rowsIn(body))
      if (body.length < size) return rows
    }
    throw new ConnectProblem('failed', `${model} has too many rows`)
  }
  /** Links are [id, name]; an empty field of any type is false. */
  const link = (value: unknown) => (Array.isArray(value) ? { id: number(value[0]), name: text(value[1]) } : { id: 0, name: '' })
  const words = (value: unknown) => (value === false ? '' : text(value))
  /** Its times are UTC; a date is Vietnam's. */
  const date = (value: unknown) => {
    const time = Date.parse(`${words(value).replace(' ', 'T')}Z`)
    return Number.isNaN(time) ? '' : new Date(time + 7 * 3_600_000).toISOString().slice(0, 10)
  }

  const factors = new Map((await list('uom.uom', [], ['factor'])).map((row) => [number(row.id), number(row.factor)]))
  const products = await list('product.product', [['type', '=', 'consu']], ['default_code', 'name', 'uom_id', 'product_tmpl_id'])
  const uses = new Map<string, number>()
  for (const row of products) uses.set(words(row.default_code), (uses.get(words(row.default_code)) ?? 0) + 1)
  const known = new Map(
    products.map((row) => {
      const code = words(row.default_code)
      // Codes are optional there and may repeat; the number behind the product never does.
      const item = !code ? `#${number(row.id)}` : uses.get(code)! > 1 ? `${code}#${number(row.id)}` : code
      return [number(row.id), { item, name: words(row.name), unit: link(row.uom_id), template: link(row.product_tmpl_id).id }]
    })
  )
  const variants = new Map<number, number[]>()
  for (const [id, { template }] of known) variants.set(template, [...(variants.get(template) ?? []), id])
  const inUnit = (qty: number, from: number, to: number) => (qty * (factors.get(from) || 1)) / (factors.get(to) || 1)

  const heads = new Map((await list('sale.order', [['state', '=', 'sale']], ['commitment_date', 'expected_date'])).map((row) => [number(row.id), date(row.commitment_date) || date(row.expected_date)]))
  const sales = await list('sale.order.line', [['state', '=', 'sale'], ['display_type', '=', false], ['product_id', '!=', false]], ['order_id', 'order_partner_id', 'product_id', 'product_uom_id', 'product_uom_qty', 'qty_delivered'])
  const purchases = await list('purchase.order.line', [['order_id.state', 'in', ['purchase', 'done']], ['display_type', '=', false], ['product_id', '!=', false]], ['order_id', 'partner_id', 'product_id', 'product_uom_id', 'product_qty', 'qty_received', 'date_planned'])
  /** One line keeps its order's number; several of one order are told apart. */
  const numbered = (rows: Row[]) => {
    const count = new Map<number, number>()
    for (const row of rows) count.set(link(row.order_id).id, (count.get(link(row.order_id).id) ?? 0) + 1)
    return (row: Row) => (count.get(link(row.order_id).id)! > 1 ? `${link(row.order_id).name}/${number(row.id)}` : link(row.order_id).name)
  }
  const [saleId, purchaseId] = [numbered(sales), numbered(purchases)]

  const quants = await list('stock.quant', [['location_id.usage', '=', 'internal']], ['product_id', 'quantity'])
  const boms = await list('mrp.bom', [['type', 'in', ['normal', 'phantom']]], ['product_tmpl_id', 'product_id', 'product_qty', 'product_uom_id'], 'sequence, id')
  const parts = await list('mrp.bom.line', [], ['bom_id', 'product_id', 'product_qty', 'product_uom_id', 'bom_product_template_attribute_value_ids'])
  const partsOf = new Map<number, Row[]>()
  for (const row of parts) partsOf.set(link(row.bom_id).id, [...(partsOf.get(link(row.bom_id).id) ?? []), row])
  const suppliers = await list('product.supplierinfo', [], ['product_tmpl_id', 'product_id', 'delay', 'min_qty'], 'sequence, id')

  const skipped = new Set<string>()
  const bom: BomRow[] = []
  for (const [id, product] of known) {
    // One made for this very variant comes before one for the whole product, like in Odoo.
    const head = boms.find((row) => link(row.product_id).id === id) ?? boms.find((row) => !link(row.product_id).id && link(row.product_tmpl_id).id === product.template)
    if (!head) continue
    const makes = inUnit(number(head.product_qty) || 1, link(head.product_uom_id).id, product.unit.id)
    for (const line of partsOf.get(number(head.id)) ?? []) {
      const part = known.get(link(line.product_id).id)
      if (!part) continue
      // A part for some variants only: which ones is not read, so a person is told.
      if (Array.isArray(line.bom_product_template_attribute_value_ids) && line.bom_product_template_attribute_value_ids.length > 0) {
        skipped.add(product.item)
        continue
      }
      bom.push({ parent: product.item, parent_name: product.name, child: part.item, name: part.name, qty: inUnit(number(line.product_qty), link(line.product_uom_id).id, part.unit.id) / makes, scrap: 0, unit: part.unit.name, substitutes: [] })
    }
  }

  return {
    rows: {
      orders: sales.flatMap((row) => {
        const product = known.get(link(row.product_id).id)
        if (!product) return []
        const count = (qty: unknown) => inUnit(number(qty), link(row.product_uom_id).id, product.unit.id)
        return [{ id: saleId(row), customer: link(row.order_partner_id).name, item: product.item, name: product.name, qty: count(row.product_uom_qty), done: count(row.qty_delivered), due: heads.get(link(row.order_id).id) ?? '' }]
      }),
      incoming: purchases.flatMap((row) => {
        const product = known.get(link(row.product_id).id)
        if (!product) return []
        return [{ id: purchaseId(row), supplier: link(row.partner_id).name, item: product.item, name: product.name, qty: inUnit(number(row.product_qty) - number(row.qty_received), link(row.product_uom_id).id, product.unit.id), unit: product.unit.name, due: date(row.date_planned) }]
      }),
      bom,
      stock: quants.flatMap((row) => {
        const product = known.get(link(row.product_id).id)
        // What Odoo reserved is for these same orders, so it stays usable.
        return product ? [{ item: product.item, name: product.name, unit: product.unit.name, qty: number(row.quantity), inspecting: 0, blocked: 0 }] : []
      }),
      items: [...known].map(([id, product]) => {
        const from = suppliers.find((row) => link(row.product_id).id === id) ?? suppliers.find((row) => !link(row.product_id).id && link(row.product_tmpl_id).id === product.template)
        // One day is what Odoo fills in by itself, so it is asked for rather than believed.
        const delay = number(from?.delay)
        return { item: product.item, name: product.name, unit: product.unit.name, lead_days: delay > 1 ? delay : null, safety: 0, min_order: number(from?.min_qty) }
      }),
    },
    skipped: [...skipped],
  }
}
