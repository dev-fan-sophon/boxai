import { inflateRawSync } from 'node:zlib'

import { boxOf, DRAFT, filled, findTask, rolesIn, spaceTasks, startTask, syncTask } from './box.ts'
import type { BoxDefinition, FieldType, FieldValue, Task } from './box.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import type { GatewayUser } from './gateway.ts'
import { phoneKey, recordsOfUser } from './records.ts'
import type { SpaceRecord } from './records.ts'
import { addSpaceFile, getSpaceFile, setAudience } from './space-files.ts'
import { spaceManagers, spaceRole } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, db } from './store.ts'
import { askSmall } from './small-model.ts'
import { netFromGross, pit, PayrollInputError } from './vn/payroll.ts'
import type { Nationality } from './vn/payroll.ts'
import { PolicyGap } from './vn/policy.ts'
import type { Region } from './vn/policy.ts'

/**
 * Payslips imported from the payroll a client already runs, in its own
 * system or a spreadsheet: Ebox does not run payroll. A CSV or XLSX file
 * becomes a proposed batch with a column mapping (from the small model,
 * or header names when it cannot help); a person confirms the mapping,
 * and the rows become payslips. Each payslip carries deterministic checks
 * of its deductions, tax and net pay against the Vietnam calculator.
 * Importing a period again replaces that period's payslips in the Space;
 * earlier batches stay in the history. On a desk that shows one run at a
 * time, a confirmed import is that month's task: it waits in the checking
 * stage until a person has settled every difference, and only then gets the
 * check report its approval needs.
 */

export const PAYROLL_ROLES = ['payroll', 'hr']
/** Differences up to this many đồng are rounding, not discrepancies. */
export const TOLERANCE = 1_000
const MAX_ROWS = 5_000
const MAX_COLUMNS = 200
const MAX_SHEET_BYTES = 50 * 1024 * 1024

export class PayrollProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

// ---------------------------------------------------------------------------
// Fields a payroll sheet may have

export const FIELDS = [
  { id: 'employee_code', label: 'Employee code', aliases: ['ma nv', 'ma nhan vien', 'ma so nhan vien', 'msnv', 'so the', 'employee code', 'employee id', 'employee no', 'emp id', 'staff id', 'staff code', '工号', '员工编号', '员工号'] },
  { id: 'employee_name', label: 'Name', aliases: ['ho ten', 'ho va ten', 'ten nhan vien', 'ten', 'name', 'full name', 'employee name', 'staff name', '姓名', '员工姓名'] },
  { id: 'email', label: 'Email', aliases: ['email', 'e mail', 'thu dien tu', '邮箱', '电子邮件'] },
  { id: 'phone', label: 'Phone', aliases: ['dien thoai', 'so dien thoai', 'sdt', 'phone', 'mobile', 'phone number', '电话', '手机', '手机号'] },
  { id: 'nationality', label: 'Nationality', aliases: ['quoc tich', 'nationality', 'citizenship', '国籍'] },
  { id: 'resident', label: 'Tax residence', aliases: ['cu tru', 'tinh trang cu tru', 'cu tru thue', 'residency', 'resident', 'tax residency', 'tax resident', '税务居民', '居民身份'] },
  { id: 'region', label: 'Minimum-wage region', aliases: ['vung', 'vung luong', 'vung luong toi thieu', 'region', 'wage region', '地区', '最低工资区域'] },
  { id: 'dependents', label: 'Dependents', aliases: ['nguoi phu thuoc', 'so nguoi phu thuoc', 'npt', 'so npt', 'dependents', 'dependants', 'no of dependents', '赡养人数', '被抚养人', '家属人数'] },
  { id: 'base_salary', label: 'Base salary', aliases: ['luong co ban', 'muc luong', 'luong chinh', 'luong hop dong', 'base salary', 'basic salary', 'base pay', '基本工资', '底薪'] },
  { id: 'contribution_salary', label: 'Insurance salary', aliases: ['luong dong bhxh', 'muc luong dong bhxh', 'luong dong bao hiem', 'tien luong dong bhxh', 'luong bhxh', 'insurance salary', 'si salary', 'salary for insurance', '社保基数', '缴费基数'] },
  { id: 'allowance_taxable', label: 'Taxable allowances', aliases: ['phu cap', 'phu cap chiu thue', 'tro cap', 'allowance', 'allowances', 'taxable allowance', '津贴', '补贴', '应税补贴'] },
  { id: 'allowance_non_taxable', label: 'Non-taxable allowances', aliases: ['phu cap khong chiu thue', 'tien an trua', 'tien an ca', 'an ca', 'non taxable allowance', 'non taxable allowances', 'meal allowance', '免税补贴', '餐补'] },
  { id: 'overtime', label: 'Overtime', aliases: ['lam them gio', 'tien lam them', 'tien lam them gio', 'luong lam them', 'tang ca', 'overtime', 'overtime pay', 'ot', '加班费', '加班工资'] },
  { id: 'gross', label: 'Gross pay', aliases: ['tong thu nhap', 'tong luong', 'luong gop', 'tong cong thu nhap', 'tong thu nhap chiu thue', 'gross', 'gross pay', 'gross salary', 'total income', 'total earnings', '应发工资', '应发合计', '税前工资'] },
  { id: 'bhxh_employee', label: 'Employee BHXH', aliases: ['bhxh', 'bhxh 8', 'bhxh nld', 'bao hiem xa hoi', 'social insurance', 'si', '养老保险', '社会保险'] },
  { id: 'bhyt_employee', label: 'Employee BHYT', aliases: ['bhyt', 'bhyt 1 5', 'bhyt nld', 'bao hiem y te', 'health insurance', 'hi', '医疗保险', '医保'] },
  { id: 'bhtn_employee', label: 'Employee BHTN', aliases: ['bhtn', 'bhtn 1', 'bhtn nld', 'bao hiem that nghiep', 'unemployment insurance', 'ui', '失业保险'] },
  { id: 'insurance_employee', label: 'Employee insurance total', aliases: ['bh nld', 'tong bh', 'tong bao hiem', 'bao hiem nld', 'khau tru bao hiem', 'bhxh bhyt bhtn', 'employee insurance', 'total insurance', 'insurance', '个人社保', '五险个人', '社保个人合计'] },
  { id: 'pit', label: 'PIT', aliases: ['thue tncn', 'thue thu nhap ca nhan', 'tncn', 'thue', 'pit', 'personal income tax', 'income tax', 'tax', '个税', '个人所得税'] },
  { id: 'other_deductions', label: 'Other deductions', aliases: ['khau tru khac', 'tam ung', 'cac khoan tru khac', 'other deductions', 'advance', 'deductions', '其他扣款', '扣款'] },
  { id: 'net', label: 'Net pay', aliases: ['thuc linh', 'thuc nhan', 'luong thuc nhan', 'luong thuc linh', 'luong net', 'net', 'net pay', 'net salary', 'take home', '实发工资', '实发', '实发金额'] },
  { id: 'employer_bhxh', label: 'Employer BHXH', aliases: ['bhxh dn', 'bhxh cty', 'bhxh cong ty', 'bhxh nsdld', 'employer bhxh', 'employer social insurance', 'company social insurance', '公司养老', '单位社保'] },
  { id: 'employer_bhyt', label: 'Employer BHYT', aliases: ['bhyt dn', 'bhyt cty', 'bhyt cong ty', 'bhyt nsdld', 'employer bhyt', 'employer health insurance', '公司医保', '单位医保'] },
  { id: 'employer_bhtn', label: 'Employer BHTN', aliases: ['bhtn dn', 'bhtn cty', 'bhtn cong ty', 'bhtn nsdld', 'employer bhtn', 'employer unemployment insurance', '公司失业', '单位失业'] },
  { id: 'employer_insurance', label: 'Employer insurance total', aliases: ['bh dn', 'bao hiem dn', 'bh cong ty', 'bao hiem cong ty', 'employer insurance', 'employer contributions', '公司社保', '单位社保合计', '公司五险'] },
  { id: 'union_fee', label: 'Union fee', aliases: ['kpcd', 'kinh phi cong doan', 'cong doan', 'union fee', 'trade union fee', '工会经费'] },
] as const

export type FieldId = (typeof FIELDS)[number]['id']
/** Each field's column; `other_earnings` holds every further column that adds to pay, such as a fuel allowance or a bonus. */
export type Mapping = Partial<Record<FieldId, number>> & { other_earnings?: number[] }
const FIELD_IDS = new Set<string>(FIELDS.map((field) => field.id))

/** A header folded for matching: no accents, lower case, single spaces; Chinese stays as written. */
export function headerKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const EMPLOYER = /(^| )(dn|cty|cong ty|nsdld|employer|company|er)( |$)|公司|单位|企业/
const contains = (header: string, alias: string) => /\p{Script=Han}/u.test(alias) ? header.includes(alias) : ` ${header} `.includes(` ${alias} `)

/** How well a header names a field: 0 for not at all. Employer columns only match employer fields. */
function headerScore(header: string, field: (typeof FIELDS)[number]): number {
  if (!header) return 0
  const employerColumn = EMPLOYER.test(header)
  const employerField = field.id.startsWith('employer_') || field.id === 'union_fee'
  if (employerColumn && (field.id.endsWith('_employee') || field.id === 'insurance_employee')) return 0
  if (!employerColumn && field.id.startsWith('employer_')) return 0
  let best = 0
  for (const alias of field.aliases) {
    if (header === alias) best = Math.max(best, 3 + alias.length / 100)
    // Short aliases such as "ot" or "si" only count on their own.
    else if (alias.length > 3 && contains(header, alias)) best = Math.max(best, 2 + alias.length / 100)
  }
  return best > 0 && employerField && employerColumn ? best + 0.5 : best
}

/** A mapping from header names alone: each field to its best column, each column used once. */
export function aliasMapping(headers: string[]): Mapping {
  const keys = headers.map(headerKey)
  const candidates: { field: FieldId; column: number; score: number }[] = []
  keys.forEach((key, column) => {
    for (const field of FIELDS) {
      const score = headerScore(key, field)
      if (score > 0) candidates.push({ field: field.id, column, score })
    }
  })
  candidates.sort((a, b) => b.score - a.score)
  const mapping: Mapping = {}
  const used = new Set<number>()
  for (const candidate of candidates) {
    if (mapping[candidate.field] !== undefined || used.has(candidate.column)) continue
    mapping[candidate.field] = candidate.column
    used.add(candidate.column)
  }
  return mapping
}

const PAY = /(^| )(phu cap|tro cap|thuong|hoa hong|chuyen can|phuc loi|truy linh|bu luong|allowance|bonus|commission|incentive|subsidy|back pay)( |$)|补贴|津贴|补助|奖|提成|补发|福利|绩效工资/
const NOT_PAY = /(^| )(tru|khau tru|phat|ngay|gio|ty le|tong|cong|bao hiem|thue|deductions?|days?|hours?|rate|total|tax|insurance)( |$)|扣|罚|天数|小时|合计|总|税|保险|社保|率/
/** Headers such as "Khác" name neither pay nor a deduction. */
const UNCLEAR = /^(khac|khoan khac|cac khoan khac|others?|其他|其它|其他 khac|其它 khac|其他 others?)$/

/**
 * Finds the columns that add to pay but match no field, since a sheet may have several allowances and a
 * mapping holds one column per field. Against a gross column, a column counts only when it brings the parts
 * closer to it, so a subtotal is not counted twice. Without one, columns named as pay count, and then the net
 * pay decides the unclear ones: added, taken off as the other deduction, or left out.
 */
export function withOtherEarnings(mapping: Mapping, headers: string[], rows: string[][]): Mapping {
  const result: Mapping = { ...mapping }
  const deduction = result.other_deductions
  // "Other" alone is no reason to call a column a deduction; the totals decide.
  if (result.gross === undefined && deduction !== undefined && UNCLEAR.test(headerKey(headers[deduction] ?? ''))) delete result.other_deductions
  const used = new Set(Object.values(result).flat())
  const candidates = headers.flatMap((header, column) => {
    const key = headerKey(header)
    const unclear = UNCLEAR.test(key)
    if (used.has(column) || (!unclear && (!PAY.test(key) || NOT_PAY.test(key) || EMPLOYER.test(key)))) return []
    const cells = rows.map((row) => row[column]?.trim() ?? '').filter(Boolean)
    const amounts = cells.map((cell) => parseAmount(cell))
    // Counts of days and marks are not money.
    if (amounts.includes(null) && cells.some((cell, index) => amounts[index] === null && cell !== '-')) return []
    return amounts.some((amount) => Math.abs(amount ?? 0) >= 1_000) ? [{ column, unclear }] : []
  })
  const at = (row: string[], field: FieldId) => (result[field] === undefined ? 0 : (parseAmount(row[result[field]!]) ?? 0))
  const insured = result.insurance_employee !== undefined || result.bhxh_employee !== undefined
  const balances = result.gross !== undefined || (result.net !== undefined && insured && result.pit !== undefined)
  const missing = rows.map((row) => {
    const parts = at(row, 'base_salary') + at(row, 'allowance_taxable') + at(row, 'allowance_non_taxable') + at(row, 'overtime')
    if (result.gross !== undefined) return at(row, 'gross') - parts
    const separate = at(row, 'bhxh_employee') + at(row, 'bhyt_employee') + at(row, 'bhtn_employee')
    return at(row, 'net') + (separate || at(row, 'insurance_employee')) + at(row, 'pit') + at(row, 'other_deductions') - parts
  })
  const off = (column?: number, sign = 1) => rows.reduce((sum, row, index) => sum + Math.abs(missing[index]! - (column === undefined ? 0 : sign * (parseAmount(row[column]) ?? 0))), 0)
  const earnings: number[] = []
  // Named columns first: what they leave unexplained is what an unclear column has to fit.
  for (const { column, unclear } of candidates.sort((a, b) => Number(a.unclear) - Number(b.unclear))) {
    if (balances && (unclear || result.gross !== undefined) && off(column) >= off()) {
      if (unclear && result.gross === undefined && result.other_deductions === undefined && off(column, -1) < off()) result.other_deductions = column
      continue
    }
    earnings.push(column)
    rows.forEach((row, index) => (missing[index]! -= parseAmount(row[column]) ?? 0))
  }
  if (earnings.length > 0) result.other_earnings = earnings.sort((a, b) => a - b)
  return result
}

/** The row that holds the headers: the one among the first 30 whose cells name the most fields. */
export function headerRow(rows: string[][]): number {
  let best = -1
  let bestCount = 0
  rows.slice(0, 30).forEach((row, index) => {
    const count = Object.keys(aliasMapping(row)).length
    if (count > bestCount) {
      best = index
      bestCount = count
    }
  })
  if (bestCount >= 2) return best
  return Math.max(0, rows.findIndex((row) => row.filter((cell) => cell.trim()).length >= 2))
}

// ---------------------------------------------------------------------------
// Reading CSV and XLSX

/** Text from a CSV's bytes: UTF-8 (with or without BOM), UTF-16 from Excel's "Unicode text", else Windows-1258. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('windows-1258').decode(bytes)
  }
}

/** Rows of a CSV or tab-separated text, with quoted cells; the delimiter is the one the first line uses most. */
export function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'))
  const delimiter = [',', ';', '\t'].map((mark) => [mark, first.split(mark).length] as const).sort((a, b) => b[1] - a[1])[0]![0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
      continue
    }
    if (char === '"' && cell === '') quoted = true
    else if (char === delimiter) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.map((cells) => cells.map((value) => value.trim()))
}

/** The files of a ZIP archive, inflated, by name. */
export function unzip(bytes: Uint8Array, wanted: (name: string) => boolean): Map<string, Buffer> {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new PayrollProblem('the file is not a valid XLSX workbook')
  const count = data.readUInt16LE(end + 10)
  let offset = data.readUInt32LE(end + 16)
  const files = new Map<string, Buffer>()
  for (let n = 0; n < count; n++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) throw new PayrollProblem('the XLSX workbook is damaged')
    const method = data.readUInt16LE(offset + 10)
    const size = data.readUInt32LE(offset + 20)
    const nameLength = data.readUInt16LE(offset + 28)
    const extraLength = data.readUInt16LE(offset + 30)
    const commentLength = data.readUInt16LE(offset + 32)
    const local = data.readUInt32LE(offset + 42)
    const name = data.toString('utf8', offset + 46, offset + 46 + nameLength)
    offset += 46 + nameLength + extraLength + commentLength
    if (!wanted(name)) continue
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28)
    const raw = data.subarray(start, start + size)
    if (method === 0) files.set(name, raw)
    else if (method === 8) files.set(name, inflateRawSync(raw, { maxOutputLength: MAX_SHEET_BYTES }))
    else throw new PayrollProblem('the XLSX workbook uses an unsupported compression')
  }
  return files
}

export const xmlText = (value: string) =>
  value
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&')

const columnIndex = (letters: string) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1

/** One worksheet as rows of cell text; `numbers` marks the cells ("row:column") the file stores as numbers, which keep their stored value. */
export type Worksheet = { name: string; rows: string[][]; numbers: Set<string> }

/**
 * The worksheets of an XLSX workbook in the order people see them, up to `sheets` of them and `limit` rows each.
 * `show` turns a stored number into what the sheet displays, from its number format; without it numbers stay as stored.
 */
export function xlsxSheets(bytes: Uint8Array, sheets = 1, limit = MAX_ROWS + 50, show?: (value: number, format: string) => string): Worksheet[] {
  const files = unzip(bytes, (name) => name === 'xl/workbook.xml' || (show !== undefined && name === 'xl/styles.xml') || name === 'xl/_rels/workbook.xml.rels' || name === 'xl/sharedStrings.xml' || name.startsWith('xl/worksheets/'))
  const workbook = files.get('xl/workbook.xml')?.toString('utf8') ?? ''
  const relations = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? ''
  const targetOf = (id: string) => new RegExp(`<Relationship\\b[^>]*Id="${id}"[^>]*Target="([^"]+)"`).exec(relations)?.[1] ?? new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${id}"`).exec(relations)?.[1]
  const listed = [...workbook.matchAll(/<sheet\b[^>]*>/g)].slice(0, sheets).flatMap((match) => {
    const id = /\br:id="([^"]+)"/.exec(match[0])?.[1]
    const target = id && targetOf(id)
    const xml = target && files.get(target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
    return xml ? [{ name: xmlText(/\bname="([^"]*)"/.exec(match[0])?.[1] ?? ''), xml: xml.toString('utf8') }] : []
  })
  if (listed.length === 0) {
    const xml = files.get('xl/worksheets/sheet1.xml') ?? [...files.entries()].find(([name]) => name.startsWith('xl/worksheets/sheet'))?.[1]
    if (!xml) throw new PayrollProblem('the XLSX workbook has no worksheet')
    listed.push({ name: '', xml: xml.toString('utf8') })
  }
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
    [...match[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => xmlText(part[1]!)).join('')
  )
  const styles = files.get('xl/styles.xml')?.toString('utf8') ?? ''
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((match) => [/numFmtId="(\d+)"/.exec(match[0])?.[1] ?? '', xmlText(/formatCode="([^"]*)"/.exec(match[0])?.[1] ?? '')]))
  const formats = [...(/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf\b[^>]*>/g)].map((match) => {
    const id = /numFmtId="(\d+)"/.exec(match[0])?.[1] ?? '0'
    return custom.get(id) ?? BUILT_IN_FORMATS[id] ?? ''
  })
  return listed.map(({ name, xml }) => ({ name, ...worksheetRows(xml, shared, limit, show && ((value, style) => show(value, formats[style] ?? ''))) }))
}

/** The number formats Excel knows by ID alone. */
const BUILT_IN_FORMATS: Record<string, string> = {
  '3': '#,##0', '4': '#,##0.00', '9': '0%', '10': '0.00%', '37': '#,##0', '38': '#,##0', '39': '#,##0.00', '40': '#,##0.00', '41': '#,##0', '42': '#,##0', '43': '#,##0.00', '44': '#,##0.00',
  '14': 'd/m/yyyy', '15': 'd-mmm-yy', '16': 'd-mmm', '17': 'mmm-yy', '18': 'h:mm', '19': 'h:mm:ss', '20': 'h:mm', '21': 'h:mm:ss', '22': 'd/m/yyyy h:mm', '45': 'mm:ss', '46': 'h:mm:ss', '47': 'mm:ss',
}

function worksheetRows(sheet: string, shared: string[], limit: number, show?: (value: number, style: number) => string): Pick<Worksheet, 'rows' | 'numbers'> {
  const rows: string[][] = []
  const numbers = new Set<string>()
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const number = Number(/\br="(\d+)"/.exec(rowMatch[1]!)?.[1] ?? rows.length + 1)
    if (number > limit) break
    const cells: string[] = []
    for (const cell of rowMatch[2]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cell[1]!
      const column = columnIndex(/\br="([A-Z]+)\d+"/.exec(attributes)?.[1] ?? 'A')
      if (column < 0 || column >= MAX_COLUMNS) continue
      const type = /\bt="([^"]+)"/.exec(attributes)?.[1] ?? 'n'
      const inner = cell[2] ?? ''
      const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let text = ''
      if (type === 's' && value !== undefined) text = shared[Number(value)] ?? ''
      else if (type === 'inlineStr') text = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((part) => xmlText(part[1]!)).join('')
      else if (type === 'b') text = value === '1' ? 'TRUE' : 'FALSE'
      else if (value !== undefined) {
        text = xmlText(value)
        if (type === 'n') {
          numbers.add(`${number - 1}:${column}`)
          if (show && Number.isFinite(Number(text))) text = show(Number(text), Number(/\bs="(\d+)"/.exec(attributes)?.[1] ?? 0))
        }
      }
      while (cells.length < column) cells.push('')
      cells[column] = text.trim()
    }
    while (rows.length < number - 1) rows.push([])
    rows.push(cells)
  }
  return { rows, numbers }
}

/** The first worksheet of an XLSX workbook as rows of cell text. */
export const parseXlsx = (bytes: Uint8Array): string[][] => xlsxSheets(bytes)[0]!.rows

/** A spreadsheet's rows from its bytes and name. */
export function readSheet(bytes: Uint8Array, name: string): string[][] {
  const lower = name.toLowerCase()
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) return parseXlsx(bytes)
  if (lower.endsWith('.xls')) throw new PayrollProblem('old .xls files cannot be read; save the sheet as .xlsx or .csv')
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) return parseCsv(decodeText(bytes))
  // An XLSX is a ZIP archive.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return parseXlsx(bytes)
  return parseCsv(decodeText(bytes))
}

/**
 * An amount in đồng as people write it: "12.345.678", "12,345,678", "12 345 678 đ",
 * "(1.000)" for a negative, or a plain number from a sheet. Null when it is not a number.
 */
export function parseAmount(raw: string | undefined): number | null {
  if (raw === undefined) return null
  let text = raw.trim().replace(/\s|đ|₫|vnd|vnđ/gi, '')
  if (!text || text === '-') return null
  let negative = false
  if (/^\(.*\)$/.test(text)) {
    negative = true
    text = text.slice(1, -1)
  }
  if (text.startsWith('-')) {
    negative = true
    text = text.slice(1)
  }
  if (!/^[\d.,]+(e[+-]?\d+)?$/i.test(text)) return null
  const dots = (text.match(/\./g) ?? []).length
  const commas = (text.match(/,/g) ?? []).length
  if (dots > 0 && commas > 0) {
    // The later mark is the decimal one.
    text = text.lastIndexOf('.') > text.lastIndexOf(',') ? text.replace(/,/g, '') : text.replace(/\./g, '').replace(',', '.')
  } else if (dots > 1 || (dots === 1 && /^\d{1,3}\.\d{3}$/.test(text))) {
    text = text.replace(/\./g, '')
  } else if (commas > 1 || (commas === 1 && /^\d{1,3},\d{3}$/.test(text))) {
    text = text.replace(/,/g, '')
  } else if (commas === 1) {
    text = text.replace(',', '.')
  }
  const value = Number(text)
  if (!Number.isFinite(value)) return null
  return Math.round(negative ? -value : value)
}

function parseNationality(raw: string | undefined, fallback: Nationality): Nationality {
  const key = headerKey(raw ?? '')
  if (!key) return fallback
  if (/^(vn|vie|viet nam|vietnam|vietnamese|nguoi viet|viet|越南|越南籍)$/.test(key)) return 'vn'
  return 'foreign'
}

function parseResident(raw: string | undefined): boolean {
  const key = headerKey(raw ?? '')
  return !/(khong cu tru|non resident|nonresident|^no$|^n$|^false$|^0$|非居民)/.test(key)
}

function parseRegion(raw: string | undefined, fallback: Region): Region {
  const key = headerKey(raw ?? '').replace(/^vung |^region |^zone /, '')
  const value = ({ '1': 1, i: 1, '2': 2, ii: 2, '3': 3, iii: 3, '4': 4, iv: 4 } as Record<string, Region>)[key]
  return value ?? fallback
}

// ---------------------------------------------------------------------------
// One row to one payslip, with its checks

export type PayslipLine = { group: 'earning' | 'employee_deduction' | 'tax' | 'employer_cost'; label: string; amount: number }
export type PayslipCheck = { key: string; label: string; expected: number; actual: number; ok: boolean; reason: string }
export type Defaults = { region: Region; nationality: Nationality }

export type BuiltPayslip = {
  employee_code: string
  employee_name: string
  email: string
  phone: string
  nationality: Nationality
  gross: number
  net: number
  employer_cost: number
  lines: PayslipLine[]
  checks: PayslipCheck[]
}

const vnd = (value: number) => value.toLocaleString('vi-VN')
const check = (key: string, label: string, expected: number, actual: number, reason: string): PayslipCheck => ({
  key,
  label,
  expected,
  actual,
  ok: Math.abs(expected - actual) <= TOLERANCE,
  reason,
})

/**
 * A payslip from one data row, or why the row cannot be one. Imported figures
 * are kept as the payslip shows them; the calculator only fills what the sheet
 * lacks (marked as estimates) and checks what it has.
 */
export function buildPayslip(period: string, row: string[], headers: string[], mapping: Mapping, defaults: Defaults): BuiltPayslip | { skip: string } {
  const cell = (field: FieldId) => (mapping[field] === undefined ? undefined : row[mapping[field]!]?.trim() || undefined)
  const money = (field: FieldId) => parseAmount(cell(field))
  const header = (field: FieldId) => (mapping[field] === undefined ? field : headers[mapping[field]!] || field)
  const name = cell('employee_name') ?? ''
  const code = cell('employee_code') ?? ''
  if (!name && !code) return { skip: 'no name or employee code' }
  const earnings = (['base_salary', 'allowance_taxable', 'allowance_non_taxable', 'overtime'] as const).filter((field) => money(field) !== null)
  const further = (mapping.other_earnings ?? []).flatMap((column) => {
    const amount = parseAmount(row[column])
    return amount ? [{ label: headers[column] || 'Thu nhập khác', amount }] : []
  })
  const parts = earnings.reduce((sum, field) => sum + money(field)!, 0) + further.reduce((sum, item) => sum + item.amount, 0)
  const gross = money('gross') ?? (earnings.length + further.length > 0 ? parts : null)
  if (gross === null || gross < 0) return { skip: 'no gross pay' }
  const nonTaxable = Math.max(0, money('allowance_non_taxable') ?? 0)
  const nationality = parseNationality(cell('nationality'), defaults.nationality)
  const resident = parseResident(cell('resident'))
  const region = parseRegion(cell('region'), defaults.region)
  const dependents = Math.max(0, Math.min(20, money('dependents') ?? 0))
  const contributionSalary = money('contribution_salary') ?? money('base_salary') ?? gross
  const salarySource =
    mapping.contribution_salary !== undefined ? '' : mapping.base_salary !== undefined ? ` Lương đóng BH lấy theo cột "${header('base_salary')}" vì bảng không có cột lương đóng bảo hiểm.` : ' Lương đóng BH lấy bằng tổng thu nhập vì bảng không có cột lương đóng bảo hiểm.'
  const calc = netFromGross({ period, gross, non_taxable: Math.min(nonTaxable, gross), contribution_salary: Math.max(0, contributionSalary), region, nationality, resident, dependents })
  const paid = calc.contributions
  const own = Object.fromEntries([...paid.employee, ...paid.employer].map((line) => [line.key, line.amount]))
  const lines: PayslipLine[] = []
  const checks: PayslipCheck[] = []

  for (const field of earnings) lines.push({ group: 'earning', label: header(field), amount: money(field)! })
  for (const item of further) lines.push({ group: 'earning', ...item })
  if (earnings.length + further.length === 0) lines.push({ group: 'earning', label: header('gross'), amount: gross })
  else if (gross - parts > 0) lines.push({ group: 'earning', label: 'Thu nhập khác', amount: gross - parts })

  const siReason = `Theo luật: tỷ lệ × lương đóng ${vnd(paid.si_base)} (lương ${vnd(paid.contribution_salary)}, trần ${vnd(paid.si_cap)}).${salarySource}`
  const uiReason =
    nationality === 'foreign'
      ? 'Người lao động nước ngoài không đóng BHTN.'
      : `Theo luật: 1% × ${vnd(paid.ui_base)} (trần vùng ${region}: ${vnd(paid.ui_cap)}).${salarySource}`
  const insuranceParts = [
    ['bhxh_employee', 'bhxh', 'BHXH người lao động', siReason],
    ['bhyt_employee', 'bhyt', 'BHYT người lao động', siReason],
    ['bhtn_employee', 'bhtn', 'BHTN người lao động', uiReason],
  ] as const
  const imported = insuranceParts.filter(([field]) => money(field) !== null)
  let insurance: number
  if (imported.length > 0) {
    insurance = 0
    for (const [field, key, label, reason] of imported) {
      const actual = money(field)!
      insurance += actual
      lines.push({ group: 'employee_deduction', label: header(field), amount: actual })
      checks.push(check(key, label, own[key] ?? 0, actual, reason))
    }
  } else if (money('insurance_employee') !== null) {
    insurance = money('insurance_employee')!
    lines.push({ group: 'employee_deduction', label: header('insurance_employee'), amount: insurance })
    checks.push(check('insurance', 'Bảo hiểm người lao động', paid.employee_total, insurance, `${siReason} ${uiReason}`))
  } else {
    insurance = paid.employee_total
    for (const line of paid.employee) lines.push({ group: 'employee_deduction', label: `${line.label} · ước tính`, amount: line.amount })
  }
  const other = money('other_deductions') ?? 0
  if (other !== 0) lines.push({ group: 'employee_deduction', label: header('other_deductions'), amount: other })

  const tax = pit({ period, taxable_income: gross - Math.min(nonTaxable, gross), insurance: resident ? insurance : 0, dependents, resident })
  const pitReason = resident
    ? `Thu nhập tính thuế ${vnd(tax.assessable)} = ${vnd(tax.taxable_income)} − bảo hiểm ${vnd(tax.insurance)} − giảm trừ bản thân ${vnd(tax.self_deduction)} − ${dependents} người phụ thuộc (${vnd(tax.dependent_deduction)}). Kiểm tra số người phụ thuộc, khoản không chịu thuế và tình trạng cư trú.`
    : `Cá nhân không cư trú: 20% × ${vnd(tax.taxable_income)}, không giảm trừ.`
  const importedPit = money('pit')
  if (importedPit !== null) {
    lines.push({ group: 'tax', label: header('pit'), amount: importedPit })
    checks.push(check('pit', 'Thuế TNCN', tax.tax, importedPit, pitReason))
  } else {
    lines.push({ group: 'tax', label: 'Thuế TNCN · ước tính', amount: tax.tax })
  }

  const expectedNet = calc.net - other
  const importedNet = money('net')
  const earlier = checks.some((item) => !item.ok)
  if (importedNet !== null) {
    checks.push(
      check(
        'net',
        'Thực lĩnh',
        expectedNet,
        importedNet,
        `Tổng thu nhập ${vnd(gross)} − bảo hiểm ${vnd(paid.employee_total)} − thuế ${vnd(calc.pit.tax)}${other ? ` − khấu trừ khác ${vnd(other)}` : ''} theo luật.${earlier ? ' Lệch một phần do các dòng trên.' : ''}${importedNet > gross ? ' Thực lĩnh cao hơn tổng thu nhập: có thể còn khoản cộng chưa được đọc từ bảng.' : ''}`
      )
    )
  }

  const employerParts = [
    ['employer_bhxh', 'employer_bhxh', 'BHXH doanh nghiệp', (own.employer_sickness_maternity ?? 0) + (own.employer_accident ?? 0) + (own.employer_retirement ?? 0), siReason],
    ['employer_bhyt', 'employer_bhyt', 'BHYT doanh nghiệp', own.employer_bhyt ?? 0, siReason],
    ['employer_bhtn', 'employer_bhtn', 'BHTN doanh nghiệp', own.employer_bhtn ?? 0, uiReason],
    ['union_fee', 'union_fee', 'Kinh phí công đoàn', own.union_fee ?? 0, `2% × ${vnd(paid.si_base)}.`],
  ] as const
  const employerImported = employerParts.filter(([field]) => money(field) !== null)
  let employerTotal = 0
  if (employerImported.length > 0 || money('employer_insurance') !== null) {
    for (const [field, key, label, expected, reason] of employerImported) {
      const actual = money(field)!
      employerTotal += actual
      lines.push({ group: 'employer_cost', label: header(field), amount: actual })
      checks.push(check(key, label, expected, actual, reason))
    }
    if (money('employer_insurance') !== null) {
      const actual = money('employer_insurance')!
      employerTotal += actual
      lines.push({ group: 'employer_cost', label: header('employer_insurance'), amount: actual })
      checks.push(check('employer_insurance', 'Bảo hiểm doanh nghiệp', paid.employer_total - (own.union_fee ?? 0), actual, siReason))
    }
  } else {
    employerTotal = paid.employer_total
    for (const line of paid.employer) lines.push({ group: 'employer_cost', label: `${line.label} · ước tính`, amount: line.amount })
  }

  return {
    employee_code: code,
    employee_name: name,
    email: (cell('email') ?? '').toLowerCase(),
    phone: cell('phone') ?? '',
    nationality,
    gross,
    net: importedNet ?? expectedNet,
    employer_cost: gross + employerTotal,
    lines,
    checks,
  }
}

// ---------------------------------------------------------------------------
// Batches and payslips

export type BatchState = 'proposed' | 'confirmed' | 'replaced' | 'discarded'

export type Batch = {
  id: string
  space_id: string
  period: string
  source_file: string
  source_file_id: string | null
  state: BatchState
  header_row: number
  headers: string[]
  mapping: Mapping
  mapping_source: 'model' | 'aliases' | 'person'
  defaults: Defaults
  row_count: number
  headcount: number
  total_gross: number
  total_net: number
  total_employer_cost: number
  discrepancies: number
  created_by: number
  created_by_name: string
  created_at: number
  confirmed_by_name: string | null
  confirmed_at: number | null
  /** The desk's task for this pay run. */
  task_id: string | null
}

export type StoredPayslip = BuiltPayslip & {
  id: string
  workspace_id: number
  space_id: string
  batch_id: string
  period: string
  user_id: number | null
  currency: 'VND'
  source_file: string
  created_at: number
  /** Who said the sheet is right although a check differs. */
  accepted_by: string | null
}

/** A payslip as people and other modules read it. */
export type Payslip = {
  id: string
  period: string
  space_id: string
  employee_name: string
  employee_code: string
  currency: 'VND'
  gross: number
  net: number
  lines: PayslipLine[]
  checks: { label: string; expected: number; actual: number; ok: boolean }[]
  source_name: string
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS payroll_batches (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      space_id TEXT NOT NULL,
      period TEXT NOT NULL,
      source_file TEXT NOT NULL,
      source_file_id TEXT,
      state TEXT NOT NULL,
      header_row INTEGER NOT NULL,
      headers TEXT NOT NULL,
      mapping TEXT NOT NULL,
      mapping_source TEXT NOT NULL,
      defaults TEXT NOT NULL,
      rows TEXT NOT NULL,
      row_count INTEGER NOT NULL,
      headcount INTEGER NOT NULL DEFAULT 0,
      total_gross INTEGER NOT NULL DEFAULT 0,
      total_net INTEGER NOT NULL DEFAULT 0,
      total_employer_cost INTEGER NOT NULL DEFAULT 0,
      discrepancies INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      confirmed_by_name TEXT,
      confirmed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS payroll_batches_space ON payroll_batches (space_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS payslips (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      space_id TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      period TEXT NOT NULL,
      employee_code TEXT NOT NULL DEFAULT '',
      employee_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      nationality TEXT NOT NULL DEFAULT 'vn',
      user_id INTEGER,
      currency TEXT NOT NULL DEFAULT 'VND',
      gross INTEGER NOT NULL,
      net INTEGER NOT NULL,
      employer_cost INTEGER NOT NULL,
      lines TEXT NOT NULL,
      checks TEXT NOT NULL,
      source_file TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payslips_space_period ON payslips (space_id, active, period);
    CREATE INDEX IF NOT EXISTS payslips_workspace ON payslips (workspace_id, active, user_id);
  `)
  // Added after payroll shipped: the task of a pay run, and who accepted a payslip's differences.
  for (const [table, column] of [['payroll_batches', 'task_id'], ['payslips', 'accepted_by']] as const) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (!columns.some((item) => item.name === column)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
  }
  ready = true
  return database
}

const BATCH_COLUMNS = `id, space_id, period, source_file, source_file_id, state, header_row, headers, mapping, mapping_source, defaults, row_count, headcount,
  total_gross, total_net, total_employer_cost, discrepancies, created_by, created_by_name, created_at, confirmed_by_name, confirmed_at, task_id`

function toBatch(row: Record<string, unknown>): Batch {
  return {
    ...(row as unknown as Batch),
    headers: JSON.parse(String(row.headers)) as string[],
    mapping: JSON.parse(String(row.mapping)) as Mapping,
    defaults: JSON.parse(String(row.defaults)) as Defaults,
  }
}

function toPayslip(row: Record<string, unknown>): StoredPayslip {
  return { ...(row as unknown as StoredPayslip), lines: JSON.parse(String(row.lines)) as PayslipLine[], checks: JSON.parse(String(row.checks)) as PayslipCheck[] }
}

export function publicPayslip(slip: StoredPayslip): Payslip {
  return {
    id: slip.id,
    period: slip.period,
    space_id: slip.space_id,
    employee_name: slip.employee_name,
    employee_code: slip.employee_code,
    currency: 'VND',
    gross: slip.gross,
    net: slip.net,
    lines: slip.lines.map(({ group, label, amount }) => ({ group, label, amount })),
    checks: slip.checks.map(({ label, expected, actual, ok }) => ({ label, expected, actual, ok })),
    source_name: slip.source_file,
  }
}

/**
 * Who runs payroll in a Space: its managers and people with the payroll or HR
 * role. Team admins count when the caller's session is known.
 */
export function mayRunPayroll(space: Space, userId: number, user?: GatewayUser): boolean {
  if (user && spaceRole(user, space) === 'manager') return true
  if (spaceManagers(space).includes(userId)) return true
  return rolesIn(space, userId).some((role) => PAYROLL_ROLES.includes(role))
}

export function getBatch(spaceId: string, id: string): Batch | undefined {
  const row = store().prepare(`SELECT ${BATCH_COLUMNS} FROM payroll_batches WHERE space_id = ? AND id = ?`).get(spaceId, id) as Record<string, unknown> | undefined
  return row && toBatch(row)
}

export function batchesOf(spaceId: string, limit = 100): Batch[] {
  return (store().prepare(`SELECT ${BATCH_COLUMNS} FROM payroll_batches WHERE space_id = ? ORDER BY created_at DESC LIMIT ?`).all(spaceId, limit) as Record<string, unknown>[]).map(toBatch)
}

function batchRows(id: string): string[][] {
  const row = store().prepare('SELECT rows FROM payroll_batches WHERE id = ?').get(id) as { rows: string } | undefined
  return row ? (JSON.parse(row.rows) as string[][]) : []
}

const MAPPING_PROMPT = `You map the columns of a payroll spreadsheet to fields. The user sends the column headers with their index and a few sample rows.
Reply with only a JSON object whose keys are field ids and whose values are the column index, for the fields the sheet has; leave out fields it does not have. Use each column at most once.
Fields: ${FIELDS.map((field) => `${field.id} (${field.label})`).join('; ')}.
Employee insurance columns are deducted from the employee's pay; employer columns (often marked DN, công ty, company, 公司) are paid by the company on top.`

/** Parses the model's mapping, keeping only known fields and existing columns. */
export function parseMapping(raw: string, columns: number): Mapping {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0]
  if (!json) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object') return {}
  const mapping: Mapping = {}
  const used = new Set<number>()
  for (const [field, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!FIELD_IDS.has(field) || typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= columns || used.has(value)) continue
    mapping[field as FieldId] = value
    used.add(value)
  }
  return mapping
}

/**
 * The proposed mapping: the small model's reading of the headers and samples,
 * with header-name matches filling the fields it left out. Header names alone
 * when the model is unavailable.
 */
export async function proposeMapping(userId: number, headers: string[], samples: string[][]): Promise<{ mapping: Mapping; source: 'model' | 'aliases' }> {
  const fallback = aliasMapping(headers)
  try {
    const content = JSON.stringify({
      headers: headers.map((header, index) => ({ index, header })),
      samples: samples.slice(0, 3).map((row) => row.slice(0, headers.length)),
    })
    const proposed = await askSmall('payroll columns', userId, MAPPING_PROMPT, content.slice(0, 12_000), (raw) => {
      const mapping = parseMapping(raw, headers.length)
      return Object.keys(mapping).length > 0 ? mapping : null
    })
    const used = new Set(Object.values(proposed))
    for (const [field, column] of Object.entries(fallback) as [FieldId, number][]) {
      if (proposed[field] === undefined && !used.has(column)) {
        proposed[field] = column
        used.add(column)
      }
    }
    return { mapping: proposed, source: 'model' }
  } catch {
    return { mapping: fallback, source: 'aliases' }
  }
}

/** A person's changes to a mapping: field id to a column index, a header text, or null to drop it. */
export function applyMapping(base: Mapping, headers: string[], input: unknown): Mapping {
  if (input === undefined || input === null) return base
  if (typeof input !== 'object' || Array.isArray(input)) throw new PayrollProblem('mapping is an object of field ids to columns')
  const mapping: Mapping = { ...base }
  const columnOf = (value: unknown, field: string) => {
    const column = typeof value === 'number' ? value : headers.findIndex((header) => headerKey(header) === headerKey(String(value)))
    if (!Number.isInteger(column) || column < 0 || column >= headers.length) throw new PayrollProblem(`no column ${JSON.stringify(value)} for ${field}`)
    return column
  }
  const release = (column: number) => {
    for (const [other, used] of Object.entries(mapping)) if (used === column) delete mapping[other as FieldId]
    const rest = mapping.other_earnings?.filter((used) => used !== column)
    if (rest?.length) mapping.other_earnings = rest
    else delete mapping.other_earnings
  }
  for (const [field, value] of Object.entries(input as Record<string, unknown>)) {
    if (field === 'other_earnings') {
      const columns = [...new Set((value === null ? [] : Array.isArray(value) ? value : [value]).map((item) => columnOf(item, field)))]
      columns.forEach(release)
      if (columns.length > 0) mapping.other_earnings = columns
      else delete mapping.other_earnings
      continue
    }
    if (!FIELD_IDS.has(field)) throw new PayrollProblem(`unknown payroll field ${field}`)
    if (value === null) {
      delete mapping[field as FieldId]
      continue
    }
    const column = columnOf(value, field)
    release(column)
    mapping[field as FieldId] = column
  }
  return mapping
}

/** What each used column of a batch is read as. */
export function mappedColumns(batch: Pick<Batch, 'headers' | 'mapping'>): { field: string; label: string; column: number; header: string }[] {
  const named = FIELDS.filter((field) => batch.mapping[field.id] !== undefined).map((field) => ({ field: field.id as string, label: field.label as string, column: batch.mapping[field.id]! }))
  const further = (batch.mapping.other_earnings ?? []).map((column) => ({ field: 'other_earnings', label: 'Other pay', column }))
  return [...named, ...further].map((item) => ({ ...item, header: batch.headers[item.column] ?? '' }))
}

/** The data rows of a sheet below its header row: rows with a name or code, without totals. */
function dataRows(rows: string[][], header: number): string[][] {
  return rows
    .slice(header + 1)
    .filter((row) => row.some((cell) => cell.trim()))
    .filter((row) => !row.some((cell) => /^(tong cong|tong|total|grand total|合计|总计|小计)$/.test(headerKey(cell))))
    .slice(0, MAX_ROWS)
}

/** Builds every row of a batch: payslips, and the rows that could not be one. */
export function buildBatch(batch: Pick<Batch, 'period' | 'headers' | 'mapping' | 'defaults'>, rows: string[][]): { payslips: BuiltPayslip[]; skipped: { row: number; reason: string }[] } {
  const payslips: BuiltPayslip[] = []
  const skipped: { row: number; reason: string }[] = []
  rows.forEach((row, index) => {
    try {
      const built = buildPayslip(batch.period, row, batch.headers, batch.mapping, batch.defaults)
      if ('skip' in built) skipped.push({ row: index + 1, reason: built.skip })
      else payslips.push(built)
    } catch (error) {
      if (error instanceof PayrollInputError || error instanceof PolicyGap) skipped.push({ row: index + 1, reason: error.message })
      else throw error
    }
  })
  return { payslips, skipped }
}

/**
 * Reads a payroll file into a proposed batch: header row, rows, and the
 * proposed mapping. Nothing becomes a payslip until a person confirms.
 */
export async function startImport(input: {
  space: Space
  by: { id: number; name: string }
  period: string
  file: { id: string | null; name: string; bytes: Uint8Array }
  defaults: Defaults
}): Promise<{ batch: Batch; preview: BuiltPayslip[]; skipped: { row: number; reason: string }[] }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) throw new PayrollProblem('period must be YYYY-MM')
  const rows = readSheet(input.file.bytes, input.file.name)
  if (rows.length === 0) throw new PayrollProblem('the file has no rows')
  const header = headerRow(rows)
  const width = Math.min(MAX_COLUMNS, Math.max(...rows.slice(header, header + 50).map((row) => row.length)))
  const headers = Array.from({ length: width }, (_, index) => rows[header]?.[index]?.trim() || `#${index + 1}`)
  const data = dataRows(rows, header)
  if (data.length === 0) throw new PayrollProblem('the file has no rows under its headers')
  const { mapping: proposed, source } = await proposeMapping(input.by.id, headers, data)
  const mapping = withOtherEarnings(proposed, headers, data)
  const id = crypto.randomUUID()
  store()
    .prepare(
      `INSERT INTO payroll_batches (id, workspace_id, space_id, period, source_file, source_file_id, state, header_row, headers, mapping, mapping_source, defaults, rows, row_count, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, input.space.workspace_id, input.space.id, input.period, input.file.name.slice(0, 300), input.file.id, header, JSON.stringify(headers), JSON.stringify(mapping), source, JSON.stringify(input.defaults), JSON.stringify(data), data.length, input.by.id, input.by.name, Date.now())
  // The sheet holds everyone's pay: only managers and the people who run payroll open it in the folder.
  if (input.file.id && !getSpaceFile(input.space.id, input.file.id)?.audience) setAudience(input.space.id, input.file.id, payrollReaders(input.space.id))
  const batch = getBatch(input.space.id, id)!
  const built = buildBatch(batch, data.slice(0, 5))
  return { batch, preview: built.payslips, skipped: buildBatch(batch, data).skipped }
}

type Person = { user_id: number; code: string; email: string; phone: string }
const normalizeCode = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().toLowerCase() : '')

function personOf(record: Pick<SpaceRecord, 'values'> & { user_id: number | null }): Person | undefined {
  if (record.user_id === null) return undefined
  const values = record.values as Record<string, unknown>
  return {
    user_id: record.user_id,
    code: normalizeCode(values.code ?? values.employee_code),
    email: normalizeCode(values.email),
    phone: typeof values.phone === 'string' ? phoneKey(values.phone) : '',
  }
}

const matches = (person: Omit<Person, 'user_id'>, slip: Pick<BuiltPayslip, 'employee_code' | 'email' | 'phone'>) =>
  (person.code !== '' && person.code === normalizeCode(slip.employee_code)) ||
  (person.email !== '' && person.email === normalizeCode(slip.email)) ||
  (person.phone !== '' && slip.phone !== '' && person.phone === phoneKey(slip.phone))

/** Team members whose employee records are bound to them, with the keys a payslip can match. */
function boundPeople(workspaceId: number): Person[] {
  const columns = db().prepare('PRAGMA table_info(records)').all() as { name: string }[]
  if (!columns.some((column) => column.name === 'user_id')) return []
  const rows = db().prepare(`SELECT "values", user_id FROM records WHERE workspace_id = ? AND user_id IS NOT NULL AND state = 'active'`).all(workspaceId) as { values: string; user_id: number }[]
  return rows.map((row) => personOf({ values: JSON.parse(row.values) as SpaceRecord['values'], user_id: row.user_id })).filter((person): person is Person => person !== undefined)
}

/**
 * A person confirms a proposed batch, with any mapping changes: its rows become
 * the period's payslips in the Space, replacing an earlier import of that period.
 */
export function confirmImport(space: Space, batchId: string, by: { id: number; name: string }, mappingChanges?: unknown): { batch: Batch; payslips: number; skipped: { row: number; reason: string }[] } {
  const batch = getBatch(space.id, batchId)
  if (!batch) throw new PayrollProblem('no such payroll import', 404)
  if (batch.state !== 'proposed') throw new PayrollProblem(`this import is already ${batch.state}`, 409)
  const mapping = applyMapping(batch.mapping, batch.headers, mappingChanges)
  const changed = JSON.stringify(mapping) !== JSON.stringify(batch.mapping)
  const { payslips, skipped } = buildBatch({ ...batch, mapping }, batchRows(batch.id))
  if (payslips.length === 0) throw new PayrollProblem('no row became a payslip; check the mapping')
  const people = boundPeople(space.workspace_id)
  const database = store()
  const now = Date.now()
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('UPDATE payslips SET active = 0 WHERE space_id = ? AND period = ? AND active = 1').run(space.id, batch.period)
    database.prepare(`UPDATE payroll_batches SET state = 'replaced' WHERE space_id = ? AND period = ? AND state = 'confirmed'`).run(space.id, batch.period)
    const insert = database.prepare(
      `INSERT INTO payslips (id, workspace_id, space_id, batch_id, period, employee_code, employee_name, email, phone, nationality, user_id, currency, gross, net, employer_cost, lines, checks, source_file, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VND', ?, ?, ?, ?, ?, ?, ?)`
    )
    let discrepancies = 0
    for (const slip of payslips) {
      const owners = [...new Set(people.filter((person) => matches(person, slip)).map((person) => person.user_id))]
      if (slip.checks.some((item) => !item.ok)) discrepancies++
      insert.run(
        crypto.randomUUID(), space.workspace_id, space.id, batch.id, batch.period, slip.employee_code, slip.employee_name, slip.email, slip.phone, slip.nationality,
        // Two people matching one payslip is a data problem; leave it unbound for a person to sort out.
        owners.length === 1 ? owners[0]! : null,
        slip.gross, slip.net, slip.employer_cost, JSON.stringify(slip.lines), JSON.stringify(slip.checks), batch.source_file, now
      )
    }
    database
      .prepare(
        `UPDATE payroll_batches SET state = 'confirmed', mapping = ?, mapping_source = ?, headcount = ?, total_gross = ?, total_net = ?, total_employer_cost = ?, discrepancies = ?, confirmed_by_name = ?, confirmed_at = ? WHERE id = ?`
      )
      .run(
        JSON.stringify(mapping), changed ? 'person' : batch.mapping_source, payslips.length,
        payslips.reduce((sum, slip) => sum + slip.gross, 0), payslips.reduce((sum, slip) => sum + slip.net, 0), payslips.reduce((sum, slip) => sum + slip.employer_cost, 0),
        discrepancies, by.name, now, batch.id
      )
    linkTask(space, getBatch(space.id, batch.id)!, by)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return { batch: getBatch(space.id, batch.id)!, payslips: payslips.length, skipped }
}

/** Roles that may open a payroll file in the folder; managers always may. */
export function payrollReaders(spaceId: string): string[] {
  const roles = boxOf(spaceId).definition.roles.map((role) => role.id).filter((id) => [...PAYROLL_ROLES, 'accounting'].includes(id))
  return roles.length > 0 ? roles : PAYROLL_ROLES
}

/** The month a task's period names, however it was typed: 2026-11, 11/2026, "Tháng 11 năm 2026". */
export function periodKey(value: FieldValue | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const [, year, month] = /(\d{4})\D+(\d{1,2})(?!\d)/.exec(value) ?? []
  const [, first, last] = /(?<!\d)(\d{1,2})\D+(\d{4})/.exec(value) ?? []
  const [y, m] = year ? [year, month!] : [last, first]
  return y && Number(m) >= 1 && Number(m) <= 12 ? `${y}-${m!.padStart(2, '0')}` : undefined
}

const holds = (definition: BoxDefinition, id: string, type: FieldType) => definition.fields.some((field) => field.id === id && field.type === type)

/**
 * Ties a confirmed import to its month's open task, or starts one. The task goes to the checking stage,
 * also from approval: whoever approves must see figures that were checked again. Desks that do not show
 * pay runs are left alone.
 */
function linkTask(space: Space, batch: Batch, by: { id: number; name: string }): void {
  const { definition } = boxOf(space.id)
  const { dashboard } = definition
  if (dashboard?.type !== 'period' || !dashboard.field) return
  const finals = new Set(definition.stages.filter((stage) => stage.final).map((stage) => stage.id))
  let task: Task | undefined = spaceTasks(space.id).find((item) => item.stage !== DRAFT && !finals.has(item.stage) && periodKey(item.fields[dashboard.field!]) === batch.period)
  if (!task) {
    const thread = createThread(by.id, `${definition.title} ${batch.period}`, DEFAULT_MODEL, space.id)
    addParticipant(thread.id, by.id, by.name)
    task = startTask(thread, space, by)
  }
  const source = batch.source_file_id ? getSpaceFile(space.id, batch.source_file_id) : undefined
  const checking = definition.stages[1]!.final ? definition.stages[0]! : definition.stages[1]!
  syncTask(
    task,
    by,
    {
      fields: {
        [dashboard.field]: batch.period,
        ...(holds(definition, 'headcount', 'number') ? { headcount: batch.headcount } : {}),
        ...(holds(definition, 'gross', 'number') ? { gross: batch.total_gross } : {}),
        ...(holds(definition, 'source', 'file') && source ? { source: { file: source.id, name: source.path } } : {}),
        // An earlier report is about the figures this import replaced.
        ...(holds(definition, 'check_report', 'file') ? { check_report: null } : {}),
      },
      stage: checking.id,
    },
    batch.source_file
  )
  store().prepare('UPDATE payroll_batches SET task_id = ? WHERE id = ?').run(task.thread_id, batch.id)
}

/** A person says the sheet is right for one payslip whose checks differ. */
export function acceptDifferences(space: Space, payslipId: string, by: { name: string }): Batch {
  const row = store().prepare('SELECT batch_id FROM payslips WHERE id = ? AND space_id = ? AND active = 1').get(payslipId, space.id) as { batch_id: string } | undefined
  if (!row) throw new PayrollProblem('no such payslip, or a newer import replaced it', 404)
  store().prepare('UPDATE payslips SET accepted_by = ? WHERE id = ?').run(by.name, payslipId)
  return getBatch(space.id, row.batch_id)!
}

const differs = (slip: Pick<StoredPayslip, 'checks'>) => slip.checks.some((item) => !item.ok)

/** Once every difference of a pay run is settled, puts the check report its approval needs on the task. */
export async function reportWhenSettled(space: Space, batch: Batch, by: { id: number; username: string; group: string }): Promise<void> {
  const task = batch.state === 'confirmed' && batch.task_id ? findTask(batch.task_id) : undefined
  const { definition } = boxOf(space.id)
  if (!task || !holds(definition, 'check_report', 'file') || filled(task.fields.check_report)) return
  const slips = spacePayslips(space.id, batch.period)
  const flagged = slips.filter(differs)
  if (flagged.some((slip) => !slip.accepted_by)) return
  const report = [
    `# Đối soát lương ${batch.period}`,
    '',
    `- Nguồn: ${batch.source_file}`,
    `- Số người: ${batch.headcount}`,
    `- Tổng thu nhập: ${vnd(batch.total_gross)} ₫`,
    `- Tổng thực lĩnh: ${vnd(batch.total_net)} ₫`,
    `- Tổng chi phí doanh nghiệp: ${vnd(batch.total_employer_cost)} ₫`,
    `- Khớp quy định: ${slips.length - flagged.length} / ${slips.length}`,
    ...flagged.flatMap((slip) => [
      '',
      `## ${slip.employee_name || slip.employee_code} (${slip.accepted_by} xác nhận bảng lương đúng)`,
      ...slip.checks.filter((item) => !item.ok).map((item) => `- ${item.label}: bảng ${vnd(item.actual)} ₫, theo quy định ${vnd(item.expected)} ₫. ${item.reason}`),
    ]),
  ].join('\n')
  const file = await addSpaceFile(by, space, new File([report], `doi-soat-${batch.period}.md`, { type: 'text/markdown' }), `payroll/${batch.period}`)
  setAudience(space.id, file.id, payrollReaders(space.id))
  // The upload takes a moment; a newer import in the meantime has figures this report does not cover.
  const current = findTask(task.thread_id)
  if (getBatch(space.id, batch.id)?.state !== 'confirmed' || !current) return
  syncTask(current, { id: by.id, name: by.username }, { fields: { check_report: { file: file.id, name: file.path } } }, file.path)
}

/** Imports confirmed before pay runs had tasks get theirs, once. */
export async function backfillPayrollTasks(): Promise<void> {
  const rows = store()
    .prepare(`SELECT b.id, b.created_by, b.created_by_name, s.id AS space FROM payroll_batches b JOIN spaces s ON s.id = b.space_id WHERE b.state = 'confirmed' AND b.task_id IS NULL AND s.archived = 0`)
    .all() as { id: string; created_by: number; created_by_name: string; space: string }[]
  for (const row of rows) {
    const space = store().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(row.space) as Space
    linkTask(space, getBatch(space.id, row.id)!, { id: row.created_by, name: row.created_by_name })
    await reportWhenSettled(space, getBatch(space.id, row.id)!, { id: row.created_by, username: row.created_by_name, group: '' }).catch((error: unknown) => console.error('payroll check report failed:', error))
  }
}

export function discardImport(space: Space, batchId: string): Batch {
  const batch = getBatch(space.id, batchId)
  if (!batch) throw new PayrollProblem('no such payroll import', 404)
  if (batch.state !== 'proposed') throw new PayrollProblem(`this import is already ${batch.state}`, 409)
  store().prepare(`UPDATE payroll_batches SET state = 'discarded' WHERE id = ?`).run(batch.id)
  return getBatch(space.id, batch.id)!
}

/** The Space's current payslips, for one period or all, newest period first. */
export function spacePayslips(spaceId: string, period?: string): StoredPayslip[] {
  const rows = period
    ? store().prepare('SELECT * FROM payslips WHERE space_id = ? AND active = 1 AND period = ? ORDER BY employee_name LIMIT ?').all(spaceId, period, MAX_ROWS)
    : store().prepare('SELECT * FROM payslips WHERE space_id = ? AND active = 1 ORDER BY period DESC, employee_name LIMIT ?').all(spaceId, MAX_ROWS)
  return (rows as Record<string, unknown>[]).map(toPayslip)
}

/**
 * A team member's own payslips across the team's Spaces, newest first: those
 * bound to them at import, and unbound ones whose employee code, email or
 * phone matches an employee record a manager has bound to them since.
 */
export function payslipsOfUser(user: GatewayUser): StoredPayslip[] {
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) return []
  const mine = recordsOfUser(workspace.id, user.id)
    .map((record) => personOf(record))
    .filter((person): person is Person => person !== undefined)
  const rows = store()
    .prepare('SELECT * FROM payslips WHERE workspace_id = ? AND active = 1 AND (user_id = ? OR user_id IS NULL) ORDER BY period DESC, created_at DESC LIMIT 2000')
    .all(workspace.id, user.id) as Record<string, unknown>[]
  return rows.map(toPayslip).filter((slip) => slip.user_id === user.id || mine.some((person) => matches(person, slip)))
}

/** A period's totals and discrepancies in a Space, from its current payslips. */
export function periodSummary(spaceId: string, period: string) {
  const slips = spacePayslips(spaceId, period)
  const flagged = slips.filter(differs)
  const byCheck = new Map<string, { label: string; count: number; difference: number }>()
  for (const slip of flagged) {
    for (const item of slip.checks.filter((entry) => !entry.ok)) {
      const entry = byCheck.get(item.key) ?? { label: item.label, count: 0, difference: 0 }
      entry.count++
      entry.difference += item.actual - item.expected
      byCheck.set(item.key, entry)
    }
  }
  return {
    period,
    headcount: slips.length,
    total_gross: slips.reduce((sum, slip) => sum + slip.gross, 0),
    total_net: slips.reduce((sum, slip) => sum + slip.net, 0),
    total_employer_cost: slips.reduce((sum, slip) => sum + slip.employer_cost, 0),
    discrepancies: flagged.length,
    /** Differences nobody has settled yet. */
    open: flagged.filter((slip) => !slip.accepted_by).length,
    unbound: slips.filter((slip) => slip.user_id === null).length,
    by_check: [...byCheck.entries()].map(([key, value]) => ({ key, ...value })),
    flagged,
  }
}
