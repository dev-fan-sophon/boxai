import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-box-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const store = await import('./store.ts')
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const { boxTools } = await import('./tools/box.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace = 10, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})

function newTask(space: ReturnType<typeof spaces.createSpace>, requester: User, title = 'task') {
  const thread = store.createThread(requester.id, title, 'm', space.id)
  store.addParticipant(thread.id, requester.id, requester.username)
  return box.startTask(thread, space, { id: requester.id, name: requester.username })
}

test('only people whose role an action names can take it, and a stale version is refused', () => {
  const manager = person(1)
  const requester = person(2)
  const other = person(3)
  const space = spaces.createSpace(manager, { name: 'Admin' })
  let task = newTask(space, requester)
  assert.equal(task.stage, 'open')
  assert.throws(() => box.act(other, space, task, 'complete', task.version, ''), box.BoxProblem, 'an unrelated member cannot complete')
  assert.throws(() => box.act(requester, space, task, 'cancel', task.version, ''), /needs a note/, 'cancelling needs a reason')
  task = box.editTask(manager, space, task, { assignee: { id: 3, name: 'u3' } }, task.version)
  assert.throws(() => box.act(other, space, task, 'complete', task.version - 1, ''), /changed since/, 'stale versions never overwrite')
  task = box.act(other, space, task, 'complete', task.version, '')
  assert.equal(task.stage, 'done')
  assert.deepEqual(box.taskEvents(task.thread_id).map((event) => event.action), ['create', 'edit', 'complete'])
  assert.throws(() => box.editTask(requester, space, task, { assignee: { id: 2, name: 'u2' } }, task.version), /managers assign/)
})

test('the agent only suggests: nothing changes until a person accepts with their own rights', async () => {
  const manager = person(1, 20)
  const requester = person(2, 20)
  const space = spaces.createSpace(manager, { name: 'HR' })
  const task = newTask(space, requester)
  const tools = boxTools({ id: task.thread_id, user_id: requester.id, model: 'm', space_id: space.id })
  const suggestTool = tools.find((tool) => tool.name === 'suggest_task_change')!
  await suggestTool.execute({ action: 'complete', due_date: '2026-12-31', reason: 'contract.pdf line 4' } as never, undefined as never, {} as never)
  const pending = box.findTask(task.thread_id)!
  assert.equal(pending.stage, 'open', 'a suggestion leaves the stage alone')
  assert.equal(pending.due_at, null)
  assert.ok(pending.suggestion)
  assert.deepEqual(
    tools.map((tool) => tool.name).filter((name) => /act|complete|approve|publish|close/.test(name)),
    [],
    'no tool lets the agent act on a task or publish a Box'
  )
  const filled = box.acceptSuggestion(requester, space, pending, pending.version, '')
  assert.ok(filled.due_at, 'the requester accepts the due date they may set')
  assert.equal(filled.stage, 'open', 'but cannot complete their own request')
  assert.deepEqual([filled.suggestion?.action, filled.suggestion?.due_date], ['complete', undefined], 'the completion stays suggested for someone who may make it')
  assert.throws(() => box.acceptSuggestion(requester, space, filled, filled.version, ''), box.BoxProblem, 'the action alone is not theirs to accept')
  const done = box.acceptSuggestion(manager, space, filled, filled.version, '')
  assert.equal(done.stage, 'done')
  assert.equal(done.suggestion, null)
})

test('a drafted task and a drafted Box wait for a person', () => {
  const manager = person(1, 30)
  const member = person(2, 30)
  const space = spaces.createSpace(manager, { name: 'Contracts' })
  const thread = store.createThread(member.id, 'Contract expiry', 'm', space.id)
  const drafted = box.draftTask(thread, space, { id: member.id, name: 'u2' }, '2027-01-15', 'contracts/a.pdf')
  assert.equal(drafted.stage, box.DRAFT)
  assert.deepEqual(box.allowedActions(manager, space, drafted), [], 'a draft has no actions before confirmation')
  assert.deepEqual(box.dueReminders(Date.parse('2027-01-15T00:00:00Z'), () => []), [], 'drafts never remind')
  assert.equal(box.confirmDraft(member, space, drafted, true).stage, 'open')

  const definition = { ...box.DEFAULT_BOX, title: 'Leave', stages: [...box.DEFAULT_BOX.stages] }
  const draft = box.draftBox(space.id, definition, { name: 'u2', via: 'agent' })
  assert.equal(box.boxOf(space.id).version, 0, 'a draft is not in force')
  assert.throws(() => box.decideBox(member, space, draft.version, true), box.BoxProblem, 'members cannot publish')
  box.decideBox(manager, space, draft.version, true)
  assert.equal(box.boxOf(space.id).definition.title, 'Leave')
  assert.throws(() => box.validateBox({ ...definition, actions: [{ id: 'x', label: 'X', from: ['open'], to: 'done', by: ['agent'] }] }), /by takes/)
})

test('viewers only read, and a private Box hides other people’s tasks from members', () => {
  const manager = person(1, 40)
  const a = person(2, 40)
  const b = person(3, 40)
  const space = spaces.createSpace(manager, { name: 'Payroll questions' })
  spaces.setSpacePerson(manager, space, 3, 'viewer', [1, 2, 3])
  assert.equal(spaces.canWrite(b, space), false)
  const task = newTask(space, a)
  assert.equal(box.canSeeTask(b, space, task), true, 'a team-wide Box shows every task')
  const draft = box.draftBox(space.id, { ...box.DEFAULT_BOX, privacy: 'own' }, { name: 'u1', via: 'user' })
  box.decideBox(manager, space, draft.version, true)
  assert.equal(box.canSeeTask(b, space, task), false, 'members see only their own tasks')
  assert.equal(box.canSeeTask(a, space, task), true)
  assert.equal(box.canSeeTask(manager, space, task), true)
  assert.equal(box.canSeeTask(person(9, 41), space, task), false, 'another team never does')
})

test('conditional actions follow the task’s fields', () => {
  const manager = person(1, 50, 'admin')
  const space = spaces.createSpace(manager, { name: 'Expenses' })
  const definition = box.validateBox({
    title: 'Expenses',
    stages: [{ id: 'submitted', label: 'Submitted' }, { id: 'approved', label: 'Approved' }, { id: 'paid', label: 'Paid', final: true }],
    fields: [{ id: 'amount', label: 'Amount', type: 'number' }],
    roles: [{ id: 'director', label: 'Director' }],
    actions: [
      { id: 'approve', label: 'Approve', from: ['submitted'], to: 'approved', by: ['manager'], if: { field: 'amount', op: 'lte', value: 5_000_000 } },
      { id: 'approve_big', label: 'Director approves', from: ['submitted'], to: 'approved', by: ['role:director'], if: { field: 'amount', op: 'gt', value: 5_000_000 } },
      { id: 'pay', label: 'Pay', from: ['approved'], to: 'paid', by: ['manager'] },
    ],
    views: [{ id: 'all', title: 'All', type: 'list' }],
  })
  box.decideBox(manager, space, box.draftBox(space.id, definition, { name: 'u1', via: 'user' }).version, true)
  const director = person(4, 50)
  box.setBoxRoles(space.id, 4, ['director'])
  let task = newTask(space, person(2, 50))
  task = box.editTask(manager, space, task, { fields: { amount: 8_000_000 } }, task.version)
  assert.deepEqual(box.allowedActions(manager, space, task).map((action) => action.id), [], 'over the limit a manager cannot approve')
  assert.deepEqual(box.allowedActions(director, space, task).map((action) => action.id), ['approve_big'])
  task = box.act(director, space, task, 'approve_big', task.version, '')
  assert.throws(() => box.editTask(person(2, 50), space, task, { fields: { amount: 50_000_000 } }, task.version), box.BoxProblem, 'the requester cannot change an approved amount')
  box.editTask(manager, space, task, { assignee: { id: 3, name: 'u3' } }, task.version)
  task = box.findTask(task.thread_id)!
  assert.throws(() => box.editTask(person(3, 50), space, task, { fields: { amount: 50_000_000 } }, task.version), /locked/, 'nor the assignee')
  assert.throws(() => box.editTask(manager, space, task, { fields: { amount: 50_000_000 } }, task.version), /locked/, 'nor a manager')
  task = box.act(manager, space, task, 'pay', task.version, '')
  assert.throws(() => box.editTask(manager, space, task, { fields: { amount: 1 } }, task.version), box.BoxProblem, 'nobody edits a finished task')
})

test('reminders go once per level, and overdue also to managers', () => {
  const manager = person(1, 60)
  const space = spaces.createSpace(manager, { name: 'Visas' })
  let task = newTask(space, person(2, 60))
  task = box.editTask(manager, space, task, { due_date: '2027-03-10' }, task.version)
  const at = (iso: string) => box.dueReminders(Date.parse(iso), () => [1]).filter((reminder) => reminder.task.thread_id === task.thread_id)
  assert.equal(at('2027-03-01T00:00:00+07:00').length, 0, 'too early')
  assert.deepEqual(at('2027-03-08T09:00:00+07:00').map((reminder) => reminder.userIds), [[2]])
  assert.equal(at('2027-03-08T10:00:00+07:00').length, 0, 'not twice')
  assert.equal(at('2027-03-10T09:00:00+07:00').length, 1, 'due day')
  assert.deepEqual(at('2027-03-11T09:00:00+07:00').map((reminder) => reminder.userIds), [[2, 1]])
  assert.equal(at('2027-03-12T09:00:00+07:00').length, 0)
})

test('an approved note stays pending when saving it fails', async () => {
  const manager = person(1, 70)
  const space = spaces.createSpace(manager, { name: 'Notes' })
  const note = box.proposeKnowledge(space.id, 't', 'u1', 'how.md', '# Cách làm', '')
  await assert.rejects(box.decideKnowledge(manager, space, note.id, true, async () => { throw new Error('storage down') }))
  assert.equal(box.pendingKnowledge(space.id).length, 1, 'the note can be approved again')
  assert.equal(await box.decideKnowledge(manager, space, note.id, true, async (draft) => draft.name), 'how.md')
  assert.equal(box.pendingKnowledge(space.id).length, 0)
})

test('every Space template is a valid Box in both languages, with a goal a Space accepts', async () => {
  const { SPACE_TEMPLATES } = await import('./templates.ts')
  for (const template of SPACE_TEMPLATES) {
    for (const lang of ['vi', 'en'] as const) {
      const definition = template.box(lang)
      assert.deepEqual(box.validateBox(definition), definition, `${template.id} (${lang}) is already canonical`)
      assert.ok(Array.from(template.goal[lang]).length <= 2000, `${template.id} (${lang}) goal fits a Space`)
    }
  }
})

test('a team role plays in every Space whose Box declares it, and only in that team', async () => {
  const roles = await import('./roles.ts')
  const admin = person(1, 60, 'admin')
  const space = spaces.createSpace(admin, { name: 'Expenses' })
  const definition = box.validateBox({
    title: 'Expenses',
    stages: [{ id: 'submitted', label: 'Submitted' }, { id: 'paid', label: 'Paid', final: true }],
    roles: [{ id: 'accounting', label: 'Accounting' }],
    actions: [{ id: 'pay', label: 'Pay', from: ['submitted'], to: 'paid', by: ['role:accounting'] }],
    views: [{ id: 'all', title: 'All', type: 'list' }],
  })
  box.decideBox(admin, space, box.draftBox(space.id, definition, { name: 'u1', via: 'user' }).version, true)
  roles.setTeamRoles(60, [{ id: 'accounting', label: 'Kế toán' }, { label: 'Giám đốc' }])
  assert.deepEqual(roles.teamRoles(60).map((role) => role.id), ['accounting', 'giam_doc'])
  roles.setMemberTeamRoles(61, 5, [])
  assert.throws(() => roles.setMemberTeamRoles(60, 5, ['ceo']), roles.RoleProblem, 'only roles the team defines')
  roles.setMemberTeamRoles(60, 5, ['accounting'])
  const task = newTask(space, person(2, 60))
  assert.deepEqual(box.allowedActions(person(5, 60), space, task).map((action) => action.id), ['pay'])
  assert.deepEqual(box.allowedActions(person(6, 60), space, task).map((action) => action.id), [], 'without the role')
  roles.setTeamRoles(60, [{ id: 'giam_doc', label: 'Giám đốc' }])
  assert.deepEqual(box.allowedActions(person(5, 60), space, task).map((action) => action.id), [], 'a removed team role is gone from its holders')
})

test('templates use the preset team roles, so a team that adds them can run the template', async () => {
  const { SPACE_TEMPLATES } = await import('./templates.ts')
  const { PRESET_ROLES } = await import('./roles.ts')
  const presets = new Set(PRESET_ROLES.map((role) => role.id))
  for (const template of SPACE_TEMPLATES) {
    for (const role of template.box('en').roles) assert.ok(presets.has(role.id), `${template.id} role ${role.id} is a preset`)
  }
})

test('only @ebox or @boxai calls the agent, and it reads each chat message once', async () => {
  const chat = await import('./chat.ts')
  for (const text of ['@ebox check this', 'please @Ebox', 'hi\n@boxai?']) assert.ok(chat.callsAgent(text), text)
  for (const text of ['@an check this', 'mail an@ebox.vn', '@eboxer', 'ebox please']) assert.ok(!chat.callsAgent(text), text)
  assert.deepEqual([...chat.mentionedHandles('Nhờ anh @eboxt1 duyệt, cc @Linh.Tran. Mail an@ebox.vn')], ['eboxt1', 'linh.tran'])
  const base = { user_id: 2, author: 'u2', badge: 'member', attachments: [], mentions: [], after_entry: 3 }
  chat.addChat({ ...base, thread_id: 'chat-a', text: 'one' })
  chat.addChat({ ...base, thread_id: 'chat-b', text: 'other thread' })
  chat.addChat({ ...base, thread_id: 'chat-a', text: 'two' })
  assert.deepEqual(chat.unseenChat('chat-a').map((message) => message.text), ['one', 'two'])
  assert.deepEqual(chat.unseenChat('chat-a'), [], 'read once')
  chat.addChat({ ...base, thread_id: 'chat-a', text: 'three' })
  assert.deepEqual(chat.unseenChat('chat-a').map((message) => message.text), ['three'])
  assert.deepEqual(chat.threadChat('chat-a').map((message) => message.text), ['one', 'two', 'three'], 'the transcript keeps all of it')
})

test('amounts read as people type them, so a typed amount cannot slip under an approval limit', () => {
  const cases: [unknown, number | null][] = [
    ['4.028.400', 4_028_400], ['40.000.000', 40_000_000], ['4,028,400', 4_028_400], ['4 028 400 đ', 4_028_400],
    ['40.000.000 VND', 40_000_000], ['1,5', 1.5], ['1.5', 1.5], ['1.234,5', 1234.5], ['1,234.5', 1234.5],
    [4028400, 4028400], ['4.02.84', null], ['abc', null], ['', null], ['1.2.3,4,5', null],
  ]
  for (const [raw, expected] of cases) assert.equal(box.parseAmount(raw), expected, String(raw))
  for (const typing of ['0002-12-20', '0020-12-20', '2026-13-01']) assert.throws(() => box.parseDue(typing), box.BoxProblem, typing)
  assert.equal(box.dueDate(box.parseDue('2026-12-20')), '2026-12-20')
  const manager = person(1, 80, 'admin')
  const space = spaces.createSpace(manager, { name: 'Expenses' })
  const definition = box.validateBox({
    title: 'Expenses',
    stages: [{ id: 'submitted', label: 'Submitted' }, { id: 'approved', label: 'Approved', final: true }],
    fields: [{ id: 'amount', label: 'Amount', type: 'number' }],
    actions: [{ id: 'approve', label: 'Approve', from: ['submitted'], to: 'approved', by: ['manager'], if: { field: 'amount', op: 'lte', value: 5_000_000 } }],
    views: [{ id: 'all', title: 'All', type: 'list' }],
  })
  box.decideBox(manager, space, box.draftBox(space.id, definition, { name: 'u1', via: 'user' }).version, true)
  let task = newTask(space, person(2, 80))
  task = box.editTask(manager, space, task, { fields: { amount: '40.000.000' } }, task.version)
  assert.equal(task.fields.amount, 40_000_000)
  assert.deepEqual(box.allowedActions(manager, space, task), [], 'forty million is over a manager’s limit')
  assert.throws(() => box.editTask(manager, space, task, { fields: { amount: '4.02.84' } }, task.version), /Enter a number/)
})

test('nobody approves or pays their own request, and its history outlives the requester’s delete button', () => {
  const manager = person(1, 90, 'admin')
  const space = spaces.createSpace(manager, { name: 'Expenses' })
  const definition = box.validateBox({
    title: 'Expenses',
    stages: [{ id: 'submitted', label: 'Submitted' }, { id: 'approved', label: 'Approved' }, { id: 'paid', label: 'Paid', final: true }],
    roles: [{ id: 'accounting', label: 'Accounting' }],
    actions: [
      { id: 'approve', label: 'Approve', from: ['submitted'], to: 'approved', by: ['manager'] },
      { id: 'pay', label: 'Pay', from: ['approved'], to: 'paid', by: ['role:accounting'] },
      { id: 'withdraw', label: 'Withdraw', from: ['submitted'], to: 'paid', by: ['requester'] },
    ],
    views: [{ id: 'all', title: 'All', type: 'list' }],
  })
  box.decideBox(manager, space, box.draftBox(space.id, definition, { name: 'u1', via: 'user' }).version, true)
  box.setBoxRoles(space.id, 2, ['accounting'])
  const accountant = person(2, 90)
  const own = newTask(space, manager, 'manager’s own expense')
  assert.deepEqual(box.allowedActions(manager, space, own).map((action) => action.id), ['withdraw'], 'a manager cannot approve their own')
  let task = newTask(space, accountant, 'accountant’s own expense')
  assert.deepEqual(box.allowedActions(accountant, space, task).map((action) => action.id), ['withdraw'], 'what names the requester stays theirs')
  const thread = store.findThread(task.thread_id)!
  assert.ok(spaces.canDeleteThread(accountant, thread), 'deletable before anyone acted')
  task = box.act(manager, space, task, 'approve', task.version, '')
  assert.deepEqual(box.allowedActions(accountant, space, task), [], 'the accountant cannot pay her own')
  assert.deepEqual(box.allowedActions(manager, space, task).map((action) => action.id), ['pay'], 'with no other accountant, a manager stands in')
  assert.deepEqual(box.allowedActions(manager, space, own).map((action) => action.id), ['withdraw'], 'but never on their own request')
  assert.ok(!spaces.canDeleteThread(accountant, thread), 'once approved, its starter cannot delete it')
  assert.ok(spaces.canDeleteThread(manager, thread), 'a manager still can')
})

test('publishing a Box that drops stages moves their tasks instead of refusing', () => {
  const manager = person(1, 60)
  const space = spaces.createSpace(manager, { name: 'Purchases' })
  const working = newTask(space, manager, 'working')
  const finished = newTask(space, manager, 'finished')
  store.db().prepare("UPDATE tasks SET stage = 'done' WHERE thread_id = ?").run(finished.thread_id)
  const deleted = newTask(space, manager, 'deleted')
  store.db().prepare('UPDATE threads SET deleted = 1 WHERE id = ?').run(deleted.thread_id)

  const definition = {
    ...box.DEFAULT_BOX,
    stages: [{ id: 'asked', label: 'Asked' }, { id: 'closed', label: 'Closed', final: true }],
    actions: [{ id: 'close', label: 'Close', from: ['asked'], to: 'closed', by: ['manager' as const] }],
    views: [{ id: 'overview', title: 'Overview', type: 'overview' as const }],
  }
  box.decideBox(manager, space, box.draftBox(space.id, definition, { name: 'u1', via: 'user' }).version, true)
  assert.equal(box.findTask(working.thread_id)!.stage, 'asked', 'unfinished work starts over in the first stage')
  assert.equal(box.findTask(finished.thread_id)!.stage, 'closed', 'finished work stays finished')
  const left = store.db().prepare('SELECT stage FROM tasks WHERE thread_id = ?').get(deleted.thread_id) as { stage: string }
  assert.equal(left.stage, 'open', 'deleted tasks are left alone')
})

test('details stay editable until the approval that reads them, then lock', () => {
  const definition = box.validateBox({
    title: 'Purchases',
    stages: [{ id: 'new', label: 'New' }, { id: 'quotes', label: 'Quotes' }, { id: 'approval', label: 'Approval' }, { id: 'ordered', label: 'Ordered' }, { id: 'done', label: 'Done', final: true }],
    fields: [{ id: 'amount', label: 'Amount', type: 'number' }],
    actions: [
      { id: 'take', label: 'Take', from: ['new'], to: 'quotes', by: ['manager'] },
      { id: 'ask', label: 'Ask', from: ['quotes'], to: 'approval', by: ['manager'] },
      { id: 'approve', label: 'Approve', from: ['approval'], to: 'ordered', by: ['manager'], if: { field: 'amount', op: 'lt', value: 100 } },
      { id: 'receive', label: 'Receive', from: ['ordered'], to: 'done', by: ['manager'] },
    ],
    views: [{ id: 'all', title: 'All', type: 'list' }],
  })
  const at = (stage: string) => box.fieldsOpen(definition, { stage } as Parameters<typeof box.fieldsOpen>[1])
  assert.deepEqual(['new', 'quotes', 'approval', 'ordered', 'done'].map(at), [true, true, true, false, false])
  assert.equal(box.fieldsOpen(box.DEFAULT_BOX, { stage: 'waiting' } as Parameters<typeof box.fieldsOpen>[1]), false, 'without approvals, the first stage only')
})
