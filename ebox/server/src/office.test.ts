import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-office-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { addAgent } = await import('./agents.ts')
const box = await import('./box.ts')
const { decideImport, readDate, startRecordImport, waitingImports } = await import('./imports.ts')
const leave = await import('./leave.ts')
const records = await import('./records.ts')
const { decideRepeat, makeDueTasks, nextDate, proposeRepeat, spaceRepeats } = await import('./repeats.ts')
const { setMemberTeamRoles, setTeamRoles } = await import('./roles.ts')
const { addSpaceFile } = await import('./space-files.ts')
const { addParticipant, createThread } = await import('./store.ts')
const training = await import('./training.ts')
const { forecast } = await import('./workforce.ts')

type User = Parameters<typeof addAgent>[0]
const person = (id: number, workspace: number, username: string, role: 'admin' | 'member' = 'member'): User => ({ id, username, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } })
const member = (user: User) => ({ user_id: user.id, username: user.username, display_name: '' })
const silent = async () => ''

test('leave counts working days, is approved by someone else, and is told only to who may know', () => {
  const [boss, lead, an, binh] = [person(1, 50, 'boss', 'admin'), person(2, 50, 'lead'), person(3, 50, 'An'), person(4, 50, 'Bình')]
  const team = [boss, lead, an, binh].map(member)
  const desk = addAgent(boss, 'leave')
  const actor = { id: 1, name: 'boss', via: 'user' as const, private: true }
  records.createRecord(desk, actor, { code: 'NV01', name: 'An', manager: { id: 2, name: 'lead' }, year: 2026, entitlement: 12, used_before: 2.5 })

  // 30 April and 1 May 2026 are holidays, 2 and 3 May a weekend: Wednesday to Monday is two working days.
  const { task: filed, days } = leave.requestLeave(an, desk, { kind: 'annual', from: '2026-04-29', to: '2026-05-04' }, team)
  const task = filed!
  assert.equal(days, 2)
  assert.equal(task.assignee_id, 2, 'it goes to the approver in the balance sheet')
  assert.throws(() => leave.requestLeave(an, desk, { kind: 'sick', from: '2026-05-04', to: '2026-05-05' }, team), /already covers/)
  assert.throws(() => leave.requestLeave(an, desk, { kind: 'annual', from: '2026-05-02', to: '2026-05-03' }, team), /already days off/)

  assert.deepEqual(box.allowedActions(an, desk, task).map((action) => action.id), ['cancel'], 'nobody approves their own leave')
  let counted = leave.leaveDays(desk, member(an), 2026)
  assert.deepEqual([counted.taken.annual, counted.waiting, counted.left], [2.5, 2, 9.5], 'a waiting request is not taken yet')
  const approved = box.act(lead, desk, task, 'approve', task.version, '')
  counted = leave.leaveDays(desk, member(an), 2026)
  assert.deepEqual([counted.taken.annual, counted.waiting, counted.left], [4.5, 0, 7.5])

  // A request over New Year counts each year's own days: 1 January is a holiday.
  const turn = leave.requestLeave(an, desk, { kind: 'personal', from: '2026-12-31', to: '2027-01-04' }, team)
  box.act(lead, desk, turn.task!, 'approve', turn.task!.version, '')
  assert.equal(leave.leaveDays(desk, member(an), 2026).taken.personal, 1)
  assert.equal(leave.leaveDays(desk, member(an), 2027).taken.personal, 1)

  box.act(boss, desk, approved, 'cancel', approved.version, '')
  assert.equal(leave.leaveDays(desk, member(an), 2026).taken.annual, 2.5, 'withdrawn leave gives its days back')

  const may = (reader: User) => leave.mayKnowLeave(reader, desk, member(an))
  assert.deepEqual([may(an), may(lead), may(boss), may(binh)], [true, true, true, false])
  setTeamRoles(50, [{ id: 'hr', label: 'Nhân sự' }])
  setMemberTeamRoles(50, 4, ['hr'])
  assert.equal(may(binh), true, 'HR sees everyone')
  assert.equal(leave.mayKnowLeave(person(9, 51, 'other', 'admin'), desk, member(an)), false, 'another team never does')
  const record = records.spaceRecords(desk.id)[0]!
  assert.equal(records.recordView(lead, desk, record).values.entitlement, undefined, 'balances are not on the shared card')
})

test('a sheet becomes records after one confirmation, and importing it again updates them', async () => {
  const boss = person(1, 60, 'boss', 'admin')
  const desk = addAgent(boss, 'assets')
  const sheet = (price: string) =>
    new File([`DANH SÁCH TÀI SẢN 2026,,,,,\n,,,,,\nMã tài sản,Tên,Nơi để,Tình trạng,Giá mua,Ngày mua\nTS-0007,Máy in HP,Tầng 2,Đang dùng,"${price}",15/03/2025\n,Máy khoan,Kho A,Hỏng nặng,1500000,45000\nTổng cộng,,,,,\n`], 'tai-san.csv', { type: 'text/csv' })
  await addSpaceFile(boss, desk, sheet('4.500.000'), '')
  const waiting = await startRecordImport(boss, desk, 'tai-san.csv', [], silent)
  assert.equal(waiting.rows.length, 2, 'the title above and the total below are not assets')
  assert.equal(waiting.skipped, 1, 'an unknown condition is left empty, not guessed')
  assert.equal(records.spaceRecords(desk.id).length, 0, 'nothing is saved before someone confirms')
  assert.throws(() => decideImport(person(2, 60, 'm'), desk, waiting.id, true), /managers/)
  assert.deepEqual(decideImport(boss, desk, waiting.id, true), { added: 2, updated: 0 })
  const byName = (name: string) => records.spaceRecords(desk.id).find((record) => record.title === name)!.values
  assert.deepEqual([byName('Máy in HP').price, byName('Máy in HP').bought], [4_500_000, '2025-03-15'])
  assert.deepEqual([byName('Máy khoan').code, byName('Máy khoan').bought], ['TS-0008', '2023-03-15'], 'an empty number gets the next one')

  await addSpaceFile(boss, desk, sheet('3.900.000'), '')
  const again = await startRecordImport(boss, desk, 'tai-san.csv', [], silent)
  assert.equal(decideImport(boss, desk, again.id, true).updated, 1)
  assert.equal(byName('Máy in HP').price, 3_900_000)
  assert.equal(waitingImports(desk.id).length, 0)
  assert.deepEqual([readDate('31/02/2026'), readDate('2026年3月5日'), readDate('5/3/2026')], [null, '2026-03-05', '2026-03-05'])
})

test('confirmed work comes back on its date, once, with its owner', () => {
  assert.equal(nextDate('2027-01-31', 'month', 31), '2027-02-28')
  assert.equal(nextDate('2027-02-28', 'month', 31), '2027-03-31', 'the 31st comes back after February')
  assert.equal(nextDate('2026-11-30', 'quarter', 30), '2027-02-28')
  const boss = person(1, 70, 'boss', 'admin')
  const desk = addAgent(boss, 'safety')
  const at = (date: string) => Date.parse(`${date}T09:00:00+07:00`)
  const made = proposeRepeat(desk, { id: 1, name: 'boss' }, { title: 'Bình chữa cháy', every: 'month', first_on: '2027-01-05', due_days: 3, assignee: { id: 5, name: 'Hoa' } }, at('2027-01-01'))
  const run = (date: string) => makeDueTasks(at(date), () => desk).map(({ task }) => task)
  assert.equal(run('2027-01-05').length, 0, 'a proposal makes nothing')
  assert.throws(() => decideRepeat(person(2, 70, 'm'), desk, made.id, true), /managers/)
  decideRepeat(boss, desk, made.id, true)
  assert.equal(run('2027-01-04').length, 0)
  const [task] = run('2027-01-05')
  assert.deepEqual([task!.assignee_id, box.dueDate(task!.due_at)], [5, '2027-01-08'])
  assert.equal(run('2027-01-05').length, 0, 'the same date makes one task')
  assert.equal(run('2027-04-20').length, 1, 'months missed while Ebox was down make one task, not three')
  assert.equal(spaceRepeats(desk.id)[0]!.next_on, '2027-05-05')
  decideRepeat(boss, desk, made.id, false)
  assert.equal(run('2027-06-20').length, 0)
})

test('a course reaches the people its learners name, and only they finish it', async () => {
  const [boss, hoa, an] = [person(1, 80, 'boss', 'admin'), person(2, 80, 'Hoa'), person(3, 80, 'An')]
  const team = [boss, hoa, an].map(member)
  setTeamRoles(80, [{ id: 'kho', label: 'Kho' }])
  setMemberTeamRoles(80, 2, ['kho'])
  const desk = addAgent(boss, 'training')
  const ids = (audience: string) => training.learnersFor(desk, audience, team).people.map((item) => item.user_id)
  assert.deepEqual(ids('kho'), [2])
  assert.deepEqual(ids('Kho, An'), [2, 3])
  assert.deepEqual(ids('全体'), [1, 2, 3])
  const file = await addSpaceFile(boss, desk, new File(['# An toàn'], 'an-toan.md', { type: 'text/markdown' }), 'training')
  const thread = createThread(1, 'An toàn hàn', 'm', desk.id)
  addParticipant(thread.id, 1, 'boss')
  let task = box.startTask(thread, desk, { id: 1, name: 'boss' })
  task = box.editTask(boss, desk, task, { fields: { material: { file: file.id, name: file.path }, audience: 'Kho, Bảo trì' } }, task.version)
  assert.throws(() => training.checkAudience(desk, task, team), /some of these learners are not in the team/, 'a group nobody is in is not skipped in silence')
  task = box.editTask(boss, desk, task, { fields: { audience: 'Kho' } }, task.version)
  task = box.act(boss, desk, task, 'ready', task.version, '')
  task = box.act(boss, desk, task, 'hand_out', task.version, '')
  assert.equal(training.handOut(task, training.checkAudience(desk, task, team)).length, 1)
  assert.equal(training.myCourses(80, 2)[0]?.title, 'An toàn hàn')
  assert.deepEqual(training.myCourses(80, 3), [])
  assert.throws(() => training.markCourse(task.thread_id, 3, true), /not found/)
  training.markCourse(task.thread_id, 2, true)
  assert.ok(training.courseLearners(task.thread_id)[0]!.finished_at)
})

test('the headcount forecast hires for growth and leavers, and never rounds a person into being', () => {
  const plan = forecast({
    months: 12,
    growth: { cautious: 0, base: 0.1, expand: -0.2 },
    roles: [
      { role: 'Hàn', headcount: 30, yearly_leavers: 0.2, follows_workload: 1, monthly_cost: 10_000_000 },
      { role: 'Kế toán', headcount: 4, yearly_leavers: 0, follows_workload: 0, monthly_cost: 20_000_000 },
    ],
  })
  const [still, base, less] = plan.cases
  assert.deepEqual([still!.total.needed, still!.total.hires], [34, 6], 'people who leave are replaced even without growth')
  assert.deepEqual([base!.roles[0]!.needed, base!.roles[0]!.hires, base!.roles[1]!.needed], [33, 9, 4])
  assert.deepEqual([less!.roles[0]!.needed, less!.roles[0]!.hires, less!.roles[0]!.surplus], [24, 0, 0], 'leavers absorb the cut')
  assert.equal(base!.cost_by_month.at(-1), 33 * 10_000_000 + 80_000_000)
  assert.throws(() => forecast({ months: 12, growth: { cautious: 0, base: 0, expand: 0 }, roles: [{ role: 'x', headcount: 1, yearly_leavers: 18, follows_workload: 1, monthly_cost: 1 }] }), /yearly_leavers/)
})
