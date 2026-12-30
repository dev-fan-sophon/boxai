import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-files-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const files = await import('./space-files.ts')
const payslips = await import('./payslips.ts')
const edits = await import('./file-edits.ts')
const filing = await import('./filing.ts')
const attachments = await import('./attachments.ts')
const runtime = await import('./runtime.ts')
const { teamFileTools } = await import('./tools/team-files.ts')
const gateway = await import('./gateway.ts')
const store = await import('./store.ts')
const records = await import('./records.ts')
const { findTemplate } = await import('./templates.ts')
await import('./arrange.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})
const desk = (user: User, template: string, name: string) => {
  const space = spaces.createSpace(user, { name })
  box.decideBox(user, space, box.draftBox(space.id, findTemplate(template)!.box('vi'), { name: user.username, via: 'user' }).version, true)
  return space
}
const file = (name: string, text: string, type = 'text/plain') => new File([text], name, { type })
const read = async (user: User, spaceId: string, id: string) => new TextDecoder().decode(await attachments.attachmentBytes(files.spaceFileAttachment(spaceId, id)!))

test('an approved month keeps its sheet, report and payment proof for good, together', async () => {
  const manager = person(1, 200)
  const space = desk(manager, 'payroll', 'Lương')
  const by = { id: 1, name: 'u1' }
  const sheet = 'Mã NV,Họ tên,Tổng thu nhập,Người phụ thuộc\nNV1,An,10000000,0'
  const added = await files.addSpaceFile(manager, space, file('luong-8.csv', sheet, 'text/csv'), 'payroll')
  const { batch } = await payslips.startImport({ space, by, period: '2026-08', file: { id: added.id, name: added.path, bytes: new TextEncoder().encode(sheet) }, defaults: { region: 1, nationality: 'vn' } })
  const confirmed = payslips.confirmImport(space, batch.id, by).batch
  await payslips.reportWhenSettled(space, confirmed, manager)
  let task = box.findTask(confirmed.task_id!)!
  assert.deepEqual([task.fields.source, task.fields.check_report].map((value) => (value as { name: string }).name), ['payroll/2026-08/luong-8.csv', 'payroll/2026-08/doi-soat-2026-08.md'])
  assert.equal(files.getSpaceFile(space.id, added.id)!.kept_at, null, 'nothing is final before the approval')

  task = box.act(manager, space, task, 'submit', task.version, '')
  task = box.act(manager, space, task, 'approve', task.version, 'ok')
  assert.throws(() => files.deleteSpaceFile(space.id, added.id), /approved/)
  assert.throws(() => files.moveSpaceFile(space.id, added.id, { folder: 'other' }), /approved/)
  const corrected = await files.addSpaceFile(manager, space, file('luong-8.csv', `${sheet}\n`, 'text/csv'), 'payroll/2026-08')
  assert.equal(corrected.version, 2, 'a correction is a new version')
  assert.throws(() => files.deleteSpaceFile(space.id, corrected.id), /approved/, 'and does not open a way around it')

  // The proof comes after the approval and stays with the month.
  const proof = await files.addSpaceFile(manager, space, file('unc.txt', 'paid'), '')
  task = box.editTask(manager, space, box.findTask(task.thread_id)!, { fields: { payment: { file: proof.id, name: proof.path } } }, box.findTask(task.thread_id)!.version)
  const kept = files.getSpaceFile(space.id, proof.id)!
  assert.equal(kept.path, 'payroll/2026-08/unc.txt')
  assert.ok(kept.kept_at)
  assert.deepEqual(kept.audience, files.getSpaceFile(space.id, added.id)!.audience, 'it names people’s pay too')
})

test('a résumé lies under its position and candidate, and its matter is about the person read from it', async () => {
  const manager = person(1, 206)
  const space = desk(manager, 'recruiting', 'Tuyển dụng')
  const cv = await files.addSpaceFile(manager, space, file('cv.txt', 'Trần Minh Khoa 0901'), '')
  const { record } = records.createRecord(space, { id: 1, name: 'u1', via: 'agent', private: false }, { name: 'Trần Minh Khoa', phone: '0901000111' }, { id: cv.id, name: cv.path })
  const thread = store.createThread(1, 'Khoa｜应聘销售', 'm', space.id)
  const task = box.startTask(thread, space, { id: 1, name: 'u1' })
  box.editTask(manager, space, task, { fields: { position: '销售', cv: { file: cv.id, name: cv.path } } }, task.version)
  assert.equal(box.findTask(thread.id)!.record_id, record!.id)
  assert.equal(files.getSpaceFile(space.id, cv.id)!.path, 'CV/销售/Trần Minh Khoa/cv.txt')
})

test('a moved file keeps its versions, its place in search, and every reference to it', async () => {
  const manager = person(1, 201)
  const space = desk(manager, 'purchasing', 'Mua hàng')
  await files.addSpaceFile(manager, space, file('bao-gia.txt', 'một'), 'cu')
  const quote = await files.addSpaceFile(manager, space, file('bao-gia.txt', 'ghế văn phòng'), 'cu')
  const other = await files.addSpaceFile(manager, space, file('khac.txt', 'x'), 'moi')
  const field = boxFileField(space.id)
  const thread = store.createThread(1, 'Mua ghế', 'm', space.id)
  const task = box.startTask(thread, space, { id: 1, name: 'u1' })
  box.editTask(manager, space, task, { fields: { [field]: { file: quote.id, name: quote.path } } }, task.version)
  files.supersede(space.id, other.path, quote.path)

  const moved = files.moveSpaceFile(space.id, quote.id, { folder: 'moi', name: 'Báo giá ghế' })
  assert.equal(moved.path, 'moi/Báo giá ghế.txt', 'the file type stays')
  assert.deepEqual(files.fileVersions(space.id, moved.path).map((item) => item.version), [2, 1])
  assert.deepEqual(box.findTask(thread.id)!.fields[field], { file: quote.id, name: moved.path })
  assert.equal(files.getSpaceFile(space.id, other.id)!.superseded_by, moved.path)
  assert.deepEqual(files.searchSpaceFiles(space.id, 'bao gia ghe').map((hit) => hit.path), [moved.path])
  assert.throws(() => files.moveSpaceFile(space.id, quote.id, { name: 'khac.txt' }), /already there/)
  assert.throws(() => files.moveSpaceFile(space.id, quote.id, { folder: '../x' }), /invalid folder/)
})
const boxFileField = (spaceId: string) => box.boxOf(spaceId).definition.fields.find((item) => item.type === 'file')!.id

test('Ebox’s changes to a file become a version only when a person saves them, and never on top of a newer one', async () => {
  const manager = person(1, 202)
  const space = spaces.createSpace(manager, { name: 'Quy định' })
  const rule = await files.addSpaceFile(manager, space, file('nghi.txt', 'Phép năm: 12 ngày\nTết: 7 ngày'), 'knowledge')
  const first = await edits.proposeEdit(space.id, rule.path, [{ find: '12 ngày', replace: '14 ngày' }], 'Tăng phép năm')
  assert.deepEqual(first.changes, [{ where: '', before: 'Phép năm: 12 ngày', after: 'Phép năm: 14 ngày' }])
  assert.equal(files.fileByPath(space.id, rule.path)!.version, 1)
  const rival = await edits.proposeEdit(space.id, rule.path, [{ find: '7 ngày', replace: '9 ngày' }], '')

  const { file: saved } = await edits.decideEdit(manager, space, first.id, true)
  assert.equal(saved!.version, 2)
  assert.equal(await read(manager, space.id, saved!.id), 'Phép năm: 14 ngày\nTết: 7 ngày')
  await assert.rejects(edits.decideEdit(manager, space, first.id, true), /already decided/)
  await assert.rejects(edits.decideEdit(manager, space, rival.id, true), /newer version/)
  assert.equal((await edits.decideEdit(manager, space, rival.id, false)).edit.state, 'dismissed')
  await assert.rejects(edits.proposeEdit(space.id, rule.path, [{ find: 'không có', replace: 'x' }], ''), /does not contain/)
})

test('a private conversation moves to a desk with its files, by its owner only', async () => {
  const [owner, boss, stranger] = [person(2, 203), person(1, 203), person(9, 204)]
  const space = desk(boss, 'payroll', 'Lương')
  const thread = store.createThread(2, 'Tính lương', 'm')
  const sent = await attachments.addAttachment(owner, file('cham-cong.txt', 'An 26'))
  await runtime.submit(thread, { content: 'tính lương', requestId: crypto.randomUUID(), entry: { kind: 'boxai.user', data: { text: 'tính lương', attachments: [attachments.viewOf(sent)] } } })
  await runtime.finalAnswer(thread)
  store.updateThread(thread.id, { status: 'idle' })
  const current = () => store.findThread(thread.id)!

  const view = await filing.filingView(owner, current(), space.id)
  assert.deepEqual([view.files, view.readers], [['cham-cong.txt'], 'own'])
  await assert.rejects(filing.fileThread(stranger, current(), space.id), /already on a desk/)
  assert.equal(filing.proposeFiling(owner, current(), space.id).id, space.id)
  assert.equal(current().space_id, null, 'a proposal moves nothing')

  const moved = await filing.fileThread(owner, current(), space.id)
  assert.equal(moved.space_id, space.id)
  assert.equal(filing.proposedFiling(thread.id), null)
  const [kept] = files.listSpaceFiles(space.id)
  assert.match(kept!.path, /cham-cong\.txt$/)
  assert.ok(files.readable(kept!, files.readerOf(space, 2)) && files.readable(kept!, files.readerOf(space, 1)))
  assert.ok(!files.readable(kept!, files.readerOf(space, 3)), 'a colleague outside the matter does not see it on a private desk')
  await assert.rejects(filing.fileThread(owner, moved, space.id), /already on a desk/)
  await runtime.closeAll()
})

test('from a private conversation Ebox finds only the files its owner may open', async () => {
  const [boss, member] = [person(1, 205, 'admin'), person(2, 205)]
  const space = spaces.createSpace(boss, { name: 'Quy định' })
  await files.addSpaceFile(boss, space, file('dich-vu-nhan-vien.txt', 'Tóm tắt dịch vụ nhân viên song ngữ'), 'knowledge')
  const secret = await files.addSpaceFile(boss, space, file('luong-nhan-vien.txt', 'nhân viên 50.000.000'), 'payroll')
  files.setAudience(space.id, secret.id, ['hr'])
  type Run = { execute: (input: unknown) => Promise<{ isError?: boolean; details?: { files: { path: string }[] } }> }
  const ask = async (user: User) => {
    gateway.seeUser(user, '')
    const [find, open] = teamFileTools({ id: 't', user_id: user.id, space_id: null }) as unknown as Run[]
    const found = await find!.execute({ query: 'nhân viên' })
    const opened = await open!.execute({ desk: 'Quy định', path: secret.path })
    return [found.details?.files.map((item) => item.path).sort(), opened.isError === true]
  }
  assert.deepEqual(await ask(member), [['knowledge/dich-vu-nhan-vien.txt'], true])
  assert.deepEqual(await ask(boss), [['knowledge/dich-vu-nhan-vien.txt', 'payroll/luong-nhan-vien.txt'], false])
})
