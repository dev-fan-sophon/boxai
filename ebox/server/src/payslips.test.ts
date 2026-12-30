import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-payslips-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
// No model answers here, so mappings come from header names.
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const records = await import('./records.ts')
const payslips = await import('./payslips.ts')
const files = await import('./space-files.ts')
const { findTemplate } = await import('./templates.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})

/** A minimal XLSX: the parts Excel writes for one sheet with shared strings. */
function xlsx(parts: Record<string, string>): Uint8Array {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(parts)) {
    const raw = Buffer.from(text, 'utf8')
    const data = deflateRawSync(raw)
    const nameBytes = Buffer.from(name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc32(raw), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc32(raw), 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(parts).length, 8)
  end.writeUInt16LE(Object.keys(parts).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, directory, end]))
}

test('header names in Vietnamese, English and Chinese map to payroll fields, and employer columns stay apart', () => {
  const vi = payslips.aliasMapping(['STT', 'Mã NV', 'Họ và tên', 'Lương cơ bản', 'Phụ cấp không chịu thuế', 'Tổng thu nhập', 'BHXH (8%)', 'BHYT (1,5%)', 'BHTN (1%)', 'BHXH DN (17,5%)', 'KPCĐ', 'Thuế TNCN', 'Thực lĩnh'])
  assert.deepEqual(vi, {
    employee_code: 1,
    employee_name: 2,
    base_salary: 3,
    allowance_non_taxable: 4,
    gross: 5,
    bhxh_employee: 6,
    bhyt_employee: 7,
    bhtn_employee: 8,
    employer_bhxh: 9,
    union_fee: 10,
    pit: 11,
    net: 12,
  })
  assert.deepEqual(payslips.aliasMapping(['Employee ID', 'Full name', 'Gross pay', 'Personal income tax', 'Net pay']), { employee_code: 0, employee_name: 1, gross: 2, pit: 3, net: 4 })
  assert.deepEqual(payslips.aliasMapping(['工号', '姓名', '应发工资', '个人所得税', '实发工资']), { employee_code: 0, employee_name: 1, gross: 2, pit: 3, net: 4 })
  // A title and a blank line above the headers are skipped.
  assert.equal(payslips.headerRow([['BẢNG LƯƠNG THÁNG 3/2026'], [], ['Mã NV', 'Họ tên', 'Tổng thu nhập', 'Thực lĩnh'], ['NV1', 'An', '1', '1']]), 2)
})

test('amounts are read as people write them in Vietnam and elsewhere', () => {
  const cases: [string, number | null][] = [
    ['12.345.678', 12_345_678],
    ['12,345,678', 12_345_678],
    ['12 345 678 đ', 12_345_678],
    ['1.500', 1_500],
    ['1,5', 2],
    ['(1.000)', -1_000],
    ['-250000', -250_000],
    ['20000000', 20_000_000],
    ['1.234.567,8', 1_234_568],
    ['', null],
    ['-', null],
    ['abc', null],
  ]
  for (const [raw, expected] of cases) assert.equal(payslips.parseAmount(raw), expected, raw)
})

test('an XLSX workbook’s first sheet is read with shared strings, inline strings and numbers in their columns', () => {
  const book = xlsx({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Lương" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Mã NV</t></si><si><t>Họ và tên</t></si><si><r><t>Tổng </t></r><r><t>thu nhập</t></r></si><si><t>Trần &amp; Co</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="D2" t="s"><v>2</v></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>NV001</t></is></c><c r="B3" t="s"><v>3</v></c><c r="D3"><v>20000000</v></c></row></sheetData></worksheet>',
  })
  const rows = payslips.readSheet(book, 'luong.xlsx')
  assert.deepEqual(rows, [[], ['Mã NV', 'Họ và tên', '', 'Tổng thu nhập'], ['NV001', 'Trần & Co', '', '20000000']])
})

const SHEET = [
  'BẢNG LƯƠNG THÁNG 03/2026',
  '',
  'Mã NV,Họ và tên,Email,Lương cơ bản,Phụ cấp không chịu thuế,Số người phụ thuộc,Tổng thu nhập,BHXH (8%),BHYT (1.5%),BHTN (1%),Thuế TNCN,Thực lĩnh',
  // Right: 20,000,000 with one dependent owes no PIT in 2026; 2,100,000 insurance; net 17,900,000.
  'NV001,Nguyễn Văn An,an@example.vn,"20.000.000",0,1,"20.000.000","1.600.000","300.000","200.000",0,"17.900.000"',
  // PIT on the 2025 deduction: 30,000,000 − 3,150,000 − 11,000,000 = 15,850,000 → 500,000 + 585,000 = 1,085,000.
  // The 2026 law gives 30,000,000 − 3,150,000 − 15,500,000 = 11,350,000 → 500,000 + 135,000 = 635,000.
  // Net on the sheet 30,730,000 − 3,150,000 − 1,085,000 = 26,495,000; by law 26,945,000.
  'NV002,Trần Thị Bình,binh@example.vn,"30.000.000","730.000",0,"30.730.000","2.400.000","450.000","300.000","1.085.000","26.495.000"',
  // 400 đồng off on BHXH is rounding, within 1,000.
  'NV003,Lê Văn Cường,,"10.000.000",0,0,"10.000.000","800.400","150.000","100.000",0,"8.949.600"',
  'Tổng cộng,,,,,,"60.730.000",,,,,',
].join('\n')

test('a payroll file becomes payslips only after a person confirms the mapping, with checks, binding and a replaceable period', async () => {
  const manager = person(1, 70)
  const member = person(2, 70)
  const space = spaces.createSpace(manager, { name: 'Lương' })
  const draft = box.draftBox(
    space.id,
    {
      ...box.DEFAULT_BOX,
      records: {
        label: 'Employee',
        title: 'name',
        key: ['code'],
        fields: [
          { id: 'name', label: 'Name', type: 'text' },
          { id: 'code', label: 'Employee no.', type: 'text' },
        ],
      },
    },
    { name: 'u1', via: 'user' }
  )
  box.decideBox(manager, space, draft.version, true)
  const cuong = records.createRecord(space, { id: 1, name: 'u1', via: 'user', private: true }, { name: 'Lê Văn Cường', code: 'NV003' }).record!
  records.bindRecord(manager, space, cuong, 3, [1, 2, 3, 4])

  assert.equal(payslips.mayRunPayroll(space, member.id, member), false, 'a member without the payroll role does not run payroll')
  const started = await payslips.startImport({
    space,
    by: { id: 1, name: 'u1' },
    period: '2026-03',
    file: { id: null, name: 'luong-03.csv', bytes: new TextEncoder().encode(SHEET) },
    defaults: { region: 1, nationality: 'vn' },
  })
  assert.equal(started.batch.state, 'proposed')
  assert.equal(started.batch.mapping_source, 'aliases')
  assert.equal(started.batch.header_row, 2)
  assert.equal(started.batch.row_count, 3, 'the totals row is left out')
  assert.equal(payslips.spacePayslips(space.id, '2026-03').length, 0, 'nothing is a payslip before a person confirms')

  const confirmed = payslips.confirmImport(space, started.batch.id, { id: 1, name: 'u1' }, { email: null })
  assert.equal(confirmed.payslips, 3)
  assert.equal(confirmed.batch.mapping_source, 'person')
  const slips = payslips.spacePayslips(space.id, '2026-03')
  const byCode = Object.fromEntries(slips.map((slip) => [slip.employee_code, slip]))
  assert.equal(byCode.NV001!.email, '', 'the person dropped the email column')
  assert.ok(byCode.NV001!.checks.every((item) => item.ok))
  const binh = byCode.NV002!
  const failed = Object.fromEntries(binh.checks.filter((item) => !item.ok).map((item) => [item.key, [item.expected, item.actual]]))
  assert.deepEqual(failed, { pit: [635_000, 1_085_000], net: [26_945_000, 26_495_000] })
  assert.match(binh.checks.find((item) => item.key === 'pit')!.reason, /người phụ thuộc/)
  assert.ok(byCode.NV003!.checks.every((item) => item.ok), 'a 400 đồng difference is rounding')
  assert.equal(byCode.NV003!.user_id, 3, 'bound at import through the employee code of a bound record')
  assert.equal(byCode.NV001!.user_id, null)

  const summary = payslips.periodSummary(space.id, '2026-03')
  assert.equal(summary.headcount, 3)
  assert.equal(summary.total_gross, 60_730_000)
  assert.equal(summary.discrepancies, 1)
  assert.deepEqual(summary.by_check.map((item) => [item.key, item.count, item.difference]), [['pit', 1, 450_000], ['net', 1, -450_000]])

  // Binding a record later finds the payslips its code matches.
  const an = records.createRecord(space, { id: 1, name: 'u1', via: 'user', private: true }, { name: 'Nguyễn Văn An', code: 'nv001' }).record!
  assert.equal(payslips.payslipsOfUser(person(4, 70)).length, 0)
  records.bindRecord(manager, space, an, 4, [1, 2, 3, 4])
  const mine = payslips.payslipsOfUser(person(4, 70)).map(payslips.publicPayslip)
  assert.equal(mine.length, 1)
  assert.deepEqual(Object.keys(mine[0]!).sort(), ['checks', 'currency', 'employee_code', 'employee_name', 'gross', 'id', 'lines', 'net', 'period', 'source_name', 'space_id'])
  assert.deepEqual(mine[0]!.lines.filter((line) => line.group === 'employee_deduction').map((line) => line.amount), [1_600_000, 300_000, 200_000])
  assert.equal(payslips.payslipsOfUser(person(3, 70))[0]?.employee_code, 'NV003')
  assert.equal(payslips.payslipsOfUser(person(3, 71)).length, 0, 'another team sees none')

  // Importing March again replaces its payslips and keeps the first batch in the history.
  const again = await payslips.startImport({
    space,
    by: { id: 1, name: 'u1' },
    period: '2026-03',
    file: { id: null, name: 'luong-03-v2.csv', bytes: new TextEncoder().encode(SHEET.split('\n').slice(0, 4).join('\n')) },
    defaults: { region: 1, nationality: 'vn' },
  })
  payslips.confirmImport(space, again.batch.id, { id: 1, name: 'u1' })
  assert.equal(payslips.spacePayslips(space.id, '2026-03').length, 1)
  assert.deepEqual(payslips.batchesOf(space.id).map((batch) => batch.state), ['confirmed', 'replaced'])
  assert.throws(() => payslips.confirmImport(space, again.batch.id, { id: 1, name: 'u1' }), /already confirmed/)
})

test('a confirmed import is the month’s task: it waits in checking until every difference is settled, and a new sheet undoes an approval', async () => {
  const manager = person(1, 72)
  const space = spaces.createSpace(manager, { name: 'Lương' })
  box.decideBox(manager, space, box.draftBox(space.id, findTemplate('payroll')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  const by = { id: 1, name: 'u1' }
  const importSheet = async (sheet: string) => {
    const { batch } = await payslips.startImport({ space, by, period: '2026-03', file: { id: null, name: 'luong.csv', bytes: new TextEncoder().encode(sheet) }, defaults: { region: 1, nationality: 'vn' } })
    const confirmed = payslips.confirmImport(space, batch.id, by).batch
    await payslips.reportWhenSettled(space, confirmed, manager)
    return confirmed
  }

  const first = await importSheet(SHEET)
  const task = () => box.findTask(first.task_id!)!
  assert.equal(task().stage, 'checking')
  assert.deepEqual([task().fields.period, task().fields.headcount, task().fields.gross], ['2026-03', 3, 60_730_000])
  assert.equal(task().fields.check_report, undefined, 'one payslip still differs')

  const flagged = payslips.spacePayslips(space.id, '2026-03').find((slip) => slip.checks.some((item) => !item.ok))!
  await payslips.reportWhenSettled(space, payslips.acceptDifferences(space, flagged.id, { name: 'u1' }), manager)
  assert.equal(payslips.periodSummary(space.id, '2026-03').open, 0)
  const report = task().fields.check_report as { file: string }
  assert.deepEqual(files.getSpaceFile(space.id, report.file)?.audience, ['hr', 'accounting'], 'the report names people’s pay')

  // The period people type names the same month, and approval of the old figures does not carry over to the new ones.
  const typed = box.editTask(manager, space, task(), { fields: { period: 'Tháng 3/2026', source: { file: 'f', name: 'luong.csv' } } }, task().version)
  const submitted = box.act(manager, space, typed, 'submit', typed.version, '')
  assert.equal(box.act(manager, space, submitted, 'approve', submitted.version, 'ok').stage, 'approved')
  assert.ok(!spaces.canDeleteThread(manager, (await import('./store.ts')).findThread(first.task_id!)!), 'a pay run does not go with its conversation')
  const second = await importSheet(SHEET)
  assert.equal(second.task_id, first.task_id)
  assert.equal(task().stage, 'checking')
  assert.equal(task().fields.check_report, undefined)
})

test('every column that adds to pay counts towards gross, and an unclear one goes where the net pay says', async () => {
  const space = spaces.createSpace(person(1, 73), { name: 'Lương nhà máy' })
  const start = async (sheet: string[]) =>
    (await payslips.startImport({ space, by: { id: 1, name: 'u1' }, period: '2026-08', file: { id: null, name: 'luong.csv', bytes: new TextEncoder().encode(sheet.join('\n')) }, defaults: { region: 1, nationality: 'vn' } })).batch
  const head = 'Mã NV,Họ tên,Lương cơ bản,Chuyên cần,Thưởng tháng,Ngày thưởng,"其他\nKhác",Bảo hiểm NLĐ,Thuế TNCN,Tổng cộng thực lĩnh'

  // An: 10,000,000 + 500,000 + 300,000 + 9,000,000 − 1,050,000 − 0 = 18,750,000.
  const added = await start([head, 'NV1,An,10000000,500000,300000,3,9000000,1050000,0,18750000', 'NV2,Bình,8000000,0,200000,1,,840000,0,7360000'])
  assert.deepEqual(added.mapping.other_earnings, [3, 4, 6])
  payslips.confirmImport(space, added.id, { id: 1, name: 'u1' })
  const [an] = payslips.spacePayslips(space.id, '2026-08')
  assert.equal(an!.gross, 19_800_000)
  assert.deepEqual(an!.lines.filter((line) => line.group === 'earning').map((line) => line.amount), [10_000_000, 500_000, 300_000, 9_000_000])

  // The same column, taken off this time: 10,000,000 + 500,000 + 300,000 − 2,000,000 − 1,050,000 = 7,750,000.
  const taken = await start([head, 'NV1,An,10000000,500000,300000,3,2000000,1050000,0,7750000'])
  assert.deepEqual([taken.mapping.other_earnings, taken.mapping.other_deductions], [[3, 4], 6])

  // With the parts already in a subtotal, they are not counted twice.
  const subtotal = await start(['Mã NV,Họ tên,Lương cơ bản,Phụ cấp,Trợ cấp xăng,Tổng thu nhập', 'NV1,An,10000000,700000,700000,10700000'])
  assert.equal(subtotal.mapping.other_earnings, undefined)

  // A person moves a column; it is never read twice.
  assert.deepEqual(payslips.applyMapping(added.mapping, added.headers, { overtime: 4 }).other_earnings, [3, 6])
  assert.equal(payslips.applyMapping(added.mapping, added.headers, { other_earnings: null }).other_earnings, undefined)
})

test('a period is read however people write the month', () => {
  for (const text of ['2026-03', '03/2026', '3-2026', 'Tháng 3 năm 2026', '2026年3月', 'Lương 2026/3']) assert.equal(payslips.periodKey(text), '2026-03', text)
  for (const text of ['Q1 2026', '13/2026', 'tháng ba', undefined]) assert.notEqual(payslips.periodKey(text), '2026-03')
  assert.equal(payslips.periodKey('13/2026'), undefined)
})
