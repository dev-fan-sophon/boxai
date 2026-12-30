import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-rules-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const files = await import('./space-files.ts')
const rules = await import('./rules.ts')
const edits = await import('./file-edits.ts')
const portal = await import('./portal.ts')
const store = await import('./store.ts')
const gateway = await import('./gateway.ts')
const { spaceFileTools } = await import('./tools/files.ts')
const { teamFileTools } = await import('./tools/team-files.ts')
const { findTemplate } = await import('./templates.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => {
  const user: User = { id, username: `u${id}`, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } }
  gateway.seeUser(user, '')
  return user
}
const text = (name: string, body: string) => new File([body], name, { type: 'text/plain' })
/** Ebox's answer about a document, as the model would give it. */
const says = (answer: object) => async () => JSON.stringify({ rule: true, desks: [], everyone: false, replaces: null, ...answer })
const settled = async (user: User) => {
  for (let tries = 0; tries < 200; tries += 1) {
    const view = rules.rulesView(user, says({}))
    if (view.every((rule) => rule.state !== 'reading')) return view
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('still reading')
}
const deskRules = (user: User, desk: string) => rules.rulesView(user).filter((rule) => rule.file.state === 'active' && rule.desks.some((item) => item.id === desk))
type Tool = { name: string; execute: (input: unknown, api: unknown) => Promise<{ output: { text: string }[]; isError?: boolean; details?: { file_edit?: { id: string; space_id: string } } }> }
const deskTool = (thread: Parameters<typeof rules.rulebookFor>[0], space: { id: string; workspace_id: number; created_by: number }, name: string) => {
  const tools = spaceFileTools(space.id, () => files.threadHidden(space, thread.id, thread.user_id), undefined, undefined, () => rules.rulebookFor(thread, space.workspace_id)) as unknown as Tool[]
  return (input: unknown) => tools.find((tool) => tool.name === name)!.execute(input, {})
}

test('a rule reaches only its desks until it is open, and nobody before an admin confirms it', async () => {
  const admin = person(1, 300, 'admin')
  const worker = person(2, 300)
  const leave = spaces.createSpace(admin, { name: 'Nghỉ phép' })
  const buying = spaces.createSpace(admin, { name: 'Mua hàng' })
  const pay = spaces.createSpace(admin, { name: 'Lương', visibility: 'members' })
  await assert.rejects(rules.addRule(worker, text('x.txt', 'x')), /admins/)
  await rules.addRule(admin, text('so-tay.txt', 'Điều 12. Nghỉ phép năm 12 ngày'), says({ desks: [leave.id, 'made-up'] }))
  await rules.addRule(admin, text('thang-luong.txt', 'Bậc 1: 9.000.000'), says({ desks: [pay.id] }))
  const waiting = await settled(admin)
  assert.deepEqual(waiting.find((rule) => rule.file.path === 'so-tay.txt')!.desks.map((desk) => desk.id), [leave.id], 'only desks that exist')

  const chat = store.createThread(worker.id, 'hỏi', 'm', leave.id)
  const elsewhere = store.createThread(worker.id, 'hỏi', 'm', buying.id)
  assert.equal(rules.rulesContext(chat, 300), undefined)
  assert.equal((await deskTool(chat, leave, 'read_file')({ path: 'company-rules/so-tay.txt' })).isError, true)
  assert.deepEqual(rules.rulesView(worker), [])

  rules.confirmRules(admin, waiting.map((rule) => ({ id: rule.id, desks: rule.desks.map((desk) => desk.id), open: false })))
  assert.match(rules.rulesContext(chat, 300)!, /company-rules\/so-tay\.txt/)
  assert.doesNotMatch(rules.rulesContext(chat, 300)!, /thang-luong/, 'the pay desk is not theirs')
  assert.match((await deskTool(chat, leave, 'read_file')({ path: 'company-rules/so-tay.txt' })).output[0]!.text, /Điều 12/)
  assert.match((await deskTool(chat, leave, 'search_files')({ query: 'nghi phep nam' })).output[0]!.text, /company-rules\/so-tay\.txt:1/)
  assert.equal((await deskTool(chat, leave, 'read_file')({ path: 'company-rules/thang-luong.txt' })).isError, true)
  assert.doesNotMatch((await deskTool(chat, leave, 'search_files')({ query: '9.000.000' })).output[0]!.text, /thang-luong/)
  assert.deepEqual(deskRules(worker, leave.id).map((rule) => rule.file.path), ['so-tay.txt'])
  assert.deepEqual(deskRules(worker, buying.id), [])
  assert.match(rules.rulesContext(elsewhere, 300)!, /other company rules/, 'another desk may still look it up')
  assert.deepEqual(portal.learningShelf(worker).map((item) => item.path), ['so-tay.txt'])

  // An admin and a member in one conversation: Ebox may say only what the member may read.
  const shared = store.createThread(admin.id, 'hỏi', 'm', leave.id)
  assert.equal((await deskTool(shared, leave, 'read_file')({ path: 'company-rules/thang-luong.txt' })).isError, false)
  store.addParticipant(shared.id, worker.id, worker.username)
  assert.equal((await deskTool(shared, leave, 'read_file')({ path: 'company-rules/thang-luong.txt' })).isError, true)

  const salary = rules.rulesView(admin).find((rule) => rule.file.path === 'thang-luong.txt')!
  assert.throws(() => rules.changeRule(worker, salary.id, { desks: [], open: true }), /admins/)
  assert.throws(() => rules.changeRule(admin, salary.id, { desks: [], open: false }), /at least one/)
  rules.changeRule(admin, salary.id, { desks: [pay.id], open: true })
  assert.equal(rules.rulesView(worker).length, 2)
  assert.deepEqual(rules.rulesView(person(3, 301, 'admin')), [], 'another team has its own')
})

test('the rulebook is not a desk', async () => {
  const admin = person(11, 310, 'admin')
  const member = person(12, 310)
  await rules.addRule(admin, text('noi-quy.txt', 'x'), says({}))
  const book = spaces.findRulebook(310)!
  assert.deepEqual(spaces.listSpaces(admin), [])
  assert.deepEqual(spaces.archivedSpaces(admin), [])
  assert.throws(() => spaces.getSpace(admin, book.id), /not found/)
  assert.equal(spaces.getFolder(member, book.id).id, book.id)
  assert.equal(spaces.canWrite(member, book), false)
  assert.equal(spaces.canWrite(admin, book), true)
  assert.throws(() => spaces.getFolder(person(13, 311, 'admin'), book.id), /not found/)
})

test('a desk’s file becomes a rule only once confirmed, with its versions; one a matter rests on stays', async () => {
  const admin = person(21, 320, 'admin')
  const space = spaces.createSpace(admin, { name: 'Hành chính' })
  box.decideBox(admin, space, box.draftBox(space.id, findTemplate('purchasing')!.box('vi'), { name: 'u21', via: 'user' }).version, true)
  await files.addSpaceFile(admin, space, text('Quy định công tác.txt', 'một'), 'knowledge')
  const travel = await files.addSpaceFile(admin, space, text('Quy định công tác.txt', 'hai'), 'knowledge')
  const used = await files.addSpaceFile(admin, space, text('Quy chế mua hàng.txt', 'x'), 'knowledge')
  await files.addSpaceFile(admin, space, text('bao-gia.txt', 'x'), '')
  const field = box.boxOf(space.id).definition.fields.find((item) => item.type === 'file')!
  const thread = store.createThread(admin.id, 'mua', 'm', space.id)
  const task = box.startTask(thread, space, { id: admin.id, name: 'u21' })
  box.editTask(admin, space, task, { fields: { [field.id]: { file: used.id, name: used.path } } }, task.version)

  assert.deepEqual(rules.ruleCandidates(admin).map((item) => item.file.path), ['knowledge/Quy định công tác.txt'])
  assert.throws(() => rules.collectRules(admin, [{ space_id: space.id, file_id: used.id }]), /stays here/)
  assert.equal(rules.collectRules(admin, undefined, says({})), 1)
  const [offered] = await settled(admin)
  assert.equal(offered!.from, 'Hành chính')
  assert.deepEqual(offered!.desks.map((desk) => desk.id), [space.id], 'its own desk is always suggested')
  assert.ok(files.fileByPath(space.id, travel.path), 'the desk keeps reading it meanwhile')

  rules.confirmRules(admin, [{ id: offered!.id, desks: [space.id], open: true }])
  const book = spaces.findRulebook(320)!
  assert.equal(files.fileByPath(space.id, travel.path), undefined)
  assert.deepEqual(files.fileVersions(book.id, 'Quy định công tác.txt').map((version) => version.version), [2, 1])
  assert.deepEqual(rules.ruleCandidates(admin), [])

  // Declined files stay and are not offered again.
  await files.addSpaceFile(admin, space, text('Quy trình in.txt', 'x'), '')
  rules.collectRules(admin, undefined, says({ rule: false }))
  const declined = (await settled(admin)).find((rule) => rule.state === 'waiting')!
  assert.equal(declined.doubtful, true)
  rules.declineRule(admin, declined.id)
  assert.ok(files.fileByPath(space.id, 'Quy trình in.txt'))
  assert.deepEqual(rules.ruleCandidates(admin), [])
})

test('confirming is all or nothing', async () => {
  const admin = person(31, 330, 'admin')
  const space = spaces.createSpace(admin, { name: 'A' })
  await files.addSpaceFile(admin, space, text('Quy định A.txt', 'x'), '')
  rules.collectRules(admin, undefined, says({}))
  await rules.addRule(admin, text('B.txt', 'x'), says({}))
  const waiting = await settled(admin)
  const [a, b] = ['Quy định A.txt', 'B.txt'].map((path) => waiting.find((rule) => rule.file.path === path)!)
  assert.throws(() => rules.confirmRules(admin, [{ id: a!.id, desks: [space.id] }, { id: b!.id, desks: [] }]), /at least one/)
  assert.ok(files.fileByPath(space.id, 'Quy định A.txt'), 'the first did not move')
  assert.equal(rules.rulesView(admin).every((rule) => rule.state === 'waiting'), true)
})

test('a changed rule waits for an admin, then the old version stays and a later date holds it back', async () => {
  const admin = person(41, 340, 'admin')
  const worker = person(42, 340)
  const space = spaces.createSpace(admin, { name: 'Nghỉ phép' })
  await rules.addRule(admin, text('phep.txt', 'Điều 3. Phép năm 12 ngày'), says({ everyone: true, desks: [space.id] }))
  const [waiting] = await settled(admin)
  rules.confirmRules(admin, [{ id: waiting!.id, desks: [space.id], open: true }])
  const book = spaces.findRulebook(340)!

  // A member asks for it in private: the change is prepared, and is not theirs to save.
  const own = store.createThread(worker.id, 'x', 'm')
  const propose = (teamFileTools(own) as unknown as Tool[]).find((tool) => tool.name === 'propose_team_file_edit')!
  const result = await propose.execute({ desk: 'Company rules', path: 'phep.txt', edits: [{ find: '12 ngày', replace: '14 ngày' }], note: 'Phép năm 14 ngày' }, {})
  assert.match(result.output[0]!.text, /admin/)
  const { id, space_id } = result.details!.file_edit!
  assert.equal(space_id, book.id)
  assert.equal(spaces.canWrite(worker, book), false)
  assert.deepEqual(edits.waitingEdits(book.id).map((edit) => edit.id), [id])
  assert.match(files.fileByPath(book.id, 'phep.txt')!.text!, /12 ngày/)

  const { file } = await edits.decideEdit(admin, book, id, true)
  assert.match(files.fileByPath(book.id, 'phep.txt')!.text!, /14 ngày/)
  assert.match(files.fileByPath(book.id, 'phep.txt', 1)!.text!, /12 ngày/)
  assert.deepEqual(edits.waitingEdits(book.id), [])
  const chat = store.createThread(worker.id, 'x', 'm', space.id)
  assert.match(rules.rulesContext(chat, 340)!, /phep\.txt" · v2/)
  files.setEffectiveFrom(book.id, file!.id, '2999-01-01')
  assert.match(rules.rulesContext(chat, 340)!, /in force only from 2999-01-01; until then version 1 applies/)

  files.moveSpaceFile(book.id, file!.id, { name: 'Nghi phep nam' })
  assert.equal(rules.rulesView(worker)[0]!.file.path, 'Nghi phep nam.txt', 'a renamed rule is still in force')

  // A newer edition under another name replaces it when the admin says so.
  await rules.addRule(admin, text('phep-2027.txt', 'Phép năm 15 ngày'), says({ desks: [space.id], replaces: 'Nghi phep nam.txt' }))
  const next = (await settled(admin)).find((rule) => rule.state === 'waiting')!
  assert.equal(next.replaces?.path, 'Nghi phep nam.txt')
  rules.confirmRules(admin, [{ id: next.id, desks: [space.id], open: true, replace: true }])
  assert.deepEqual(deskRules(worker, space.id).map((rule) => rule.file.path), ['phep-2027.txt'])
  files.setEffectiveFrom(book.id, files.fileByPath(book.id, 'phep-2027.txt')!.id, '2999-01-01')
  assert.match(rules.rulesContext(chat, 340)!, /phep-2027\.txt" · v1 · in force only from 2999-01-01; until then "company-rules\/Nghi phep nam\.txt" applies/)
})
