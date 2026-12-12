import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-records-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
const store = await import('./store.ts')
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const records = await import('./records.ts')
const handover = await import('./handover.ts')
const roles = await import('./roles.ts')
const files = await import('./space-files.ts')
const { spaceFileTools } = await import('./tools/files.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})

function employees(manager: User, space: ReturnType<typeof spaces.createSpace>) {
  const definition = {
    ...box.DEFAULT_BOX,
    records: {
      label: 'Employee',
      title: 'name',
      key: ['code'],
      fields: [
        { id: 'name', label: 'Name', type: 'text' },
        { id: 'code', label: 'Employee no.', type: 'text' },
        { id: 'start', label: 'Start', type: 'date' },
        { id: 'salary', label: 'Salary', type: 'number' },
      ],
      track: [{ field: 'start', days: 7 }],
      private: ['salary'],
    },
  }
  const draft = box.draftBox(space.id, definition, { name: 'u1', via: 'user' })
  box.decideBox(manager, space, draft.version, true)
}

test('a record refuses a second one with the same key, hides private fields, and keeps conflicting readings for a person', () => {
  const manager = person(1, 50)
  const member = person(2, 50)
  const space = spaces.createSpace(manager, { name: 'People' })
  employees(manager, space)
  const made = records.createRecord(space, { id: 1, name: 'u1', via: 'user', private: true }, { name: 'Lan', code: 'NV-001', salary: '9.000.000' })
  const lan = made.record!
  assert.equal(lan.values.salary, 9_000_000)
  assert.equal(records.findRecord(space.id, `#${lan.number}`)?.id, lan.id, 'the agent may name a record by its number')
  const drafted = records.createRecord(space, { id: 9, name: 'Ebox', via: 'agent', private: true }, { name: 'Minh', code: 'NV-002' }).record!
  assert.equal(records.createRecord(space, { id: 9, name: 'Ebox', via: 'agent', private: true }, { name: 'Minh again', code: 'NV-002' }).duplicate?.id, drafted.id, 'a draft counts before anyone confirms it')
  const again = records.createRecord(space, { id: 2, name: 'u2', via: 'user', private: false }, { name: 'Lan B', code: 'nv 001' })
  assert.equal(again.duplicate?.id, lan.id, 'the same employee number with other spacing is the same person')
  assert.throws(() => records.createRecord(space, { id: 2, name: 'u2', via: 'user', private: false }, { name: 'X', code: 'NV-9', salary: 1 }), /managers set Salary/)
  assert.deepEqual(Object.keys(records.recordView(member, space, lan).values).sort(), ['code', 'name'])
  assert.deepEqual(records.recordValues(member, space, lan).map((value) => value.field).includes('salary'), false)

  assert.equal(records.proposeValues(space, lan, 'Ebox', { name: 'Lan', start: '2027-01-10' }, { id: null, name: 'contract.pdf · v1' }), 1, 'only the differing value is proposed')
  assert.equal(records.findRecord(space.id, lan.id)!.values.start, undefined, 'a proposal is not a value yet')
  const proposal = records.recordValues(manager, space, lan).find((value) => value.state === 'proposed')!
  assert.equal(proposal.source_name, 'contract.pdf · v1')
  const taken = records.decideValue(member, space, lan, proposal.id, true)
  assert.equal(taken.values.start, '2027-01-10')
})

test('a tracked date drafts one task before it, tied to the record', () => {
  const manager = person(1, 51)
  const space = spaces.createSpace(manager, { name: 'People' })
  employees(manager, space)
  const lan = records.createRecord(space, { id: 1, name: 'u1', via: 'user', private: true }, { name: 'Lan', code: 'A1', start: '2027-01-10' }).record!
  const spaceOf = (id: string) => (id === space.id ? space : undefined)
  assert.deepEqual(records.trackDates(Date.parse('2026-12-20T00:00:00Z'), spaceOf), [], 'too early')
  const due = records.trackDates(Date.parse('2027-01-05T00:00:00Z'), spaceOf)
  assert.equal(due.length, 1)
  assert.equal(due[0]!.task.stage, box.DRAFT)
  assert.equal(due[0]!.task.record_id, lan.id)
  assert.deepEqual(records.trackDates(Date.parse('2027-01-06T00:00:00Z'), spaceOf), [], 'once per date')
  assert.deepEqual(records.recordTasks(lan.id).map((task) => task.thread_id), [due[0]!.task.thread_id])
})

test('handover moves work only when the successor accepts it, item by item', async () => {
  const delegation = await import('./delegation.ts')
  const admin = { id: 1, name: 'u1', admin: true }
  const manager = person(1, 52, 'admin')

  const space = spaces.createSpace(manager, { name: 'Admin' })
  roles.setTeamRoles(52, [{ id: 'accounting', label: 'Accounting' }])
  roles.setMemberTeamRoles(52, 2, ['accounting'])
  const thread = store.createThread(1, 'repair', 'm', space.id)
  let task = box.startTask(thread, space, { id: 1, name: 'u1' })
  task = box.editTask(manager, space, task, { assignee: { id: 2, name: 'u2' } }, task.version)
  const duty = delegation.addDelegation(52, admin, { id: 1, name: 'u1' }, { id: 2, name: 'u2' }, '2026-01-01', '2099-01-01', '')
  const opened = handover.startHandover(52, admin, { id: 2, name: 'u2' }, 'leaving')
  const items = handover.handoverItems(opened.id)
  assert.deepEqual(items.map((item) => item.kind).sort(), ['stand_in', 'task', 'team_role'])
  assert.throws(() => handover.assignItems(52, { id: 3, name: 'u3', admin: false }, opened.id, [items[0]!.id], { id: 3, name: 'u3' }), handover.HandoverProblem)
  handover.assignItems(52, admin, opened.id, items.map((item) => item.id), { id: 3, name: 'u3' }, 'waiting for the supplier')
  assert.equal(box.findTask(task.thread_id)!.assignee_id, 2, 'assigning is not moving')
  const taskItem = items.find((item) => item.kind === 'task')!
  handover.answerItems(52, { id: 3, name: 'u3', admin: false }, opened.id, [taskItem.id], true)
  assert.equal(box.findTask(task.thread_id)!.assignee_id, 3)
  assert.match(box.taskEvents(task.thread_id).at(-1)!.detail, /waiting for the supplier/)
  assert.equal(handover.visibleHandovers(52, admin)[0]!.state, 'open', 'one item still waits')
  handover.answerItems(52, { id: 3, name: 'u3', admin: false }, opened.id, [items.find((item) => item.kind === 'team_role')!.id], true)
  assert.deepEqual([roles.memberTeamRoles(52, 2), roles.memberTeamRoles(52, 3)], [[], ['accounting']])
  assert.equal(handover.visibleHandovers(52, admin)[0]!.state, 'open', 'the stand-in duty still waits')
  assert.deepEqual(delegation.standingInFor(52, 2).map((who) => who.id), [1], 'the leaver stands in until someone takes it over')
  handover.answerItems(52, { id: 3, name: 'u3', admin: false }, opened.id, [items.find((item) => item.kind === 'stand_in')!.id], true)
  assert.deepEqual([delegation.standingInFor(52, 2), delegation.standingInFor(52, 3).map((who) => who.id)], [[], [1]])
  assert.equal(delegation.teamDelegations(52).find((row) => row.id === duty.id)?.to_id, 3)
  assert.equal(handover.visibleHandovers(52, admin)[0]!.state, 'closed')
})

test('a file limited to a role, or an unreviewed translation, is absent for everyone else, including the agent', async () => {
  const manager = person(1, 53)
  const space = spaces.createSpace(manager, { name: 'HR' })
  const user = { id: 1, username: 'u1', group: 'default' }
  const salary = await files.addSpaceFile(user, space, new File(['Lương Lan 9.000.000'], 'luong.txt', { type: 'text/plain' }), 'hr')
  const policy = await files.addSpaceFile(user, space, new File(['Quy định ca đêm'], 'policy.txt', { type: 'text/plain' }), '')
  await new Promise((resolve) => setTimeout(resolve, 50))
  files.setAudience(space.id, salary.id, ['hr'])
  const vi = await files.addSpaceFile(user, space, new File(['Ca đêm bản dịch'], 'policy.vi.md', { type: 'text/markdown' }), '', { translation_of: policy.path })
  await new Promise((resolve) => setTimeout(resolve, 50))
  const member = { manager: false, roles: [] }
  assert.deepEqual([...files.hiddenPaths(space.id, member)].sort(), ['hr/luong.txt', 'policy.vi.md'])
  assert.deepEqual([...files.hiddenPaths(space.id, { manager: false, roles: ['hr', 'bilingual'] })], [])
  const [list, search] = spaceFileTools(space.id, () => files.hiddenPaths(space.id, member))
  assert.doesNotMatch(JSON.stringify(await list!.execute({}, undefined as never, {} as never)), /luong|policy\.vi/)
  assert.doesNotMatch(JSON.stringify(await search!.execute({ query: 'Lương' }, undefined as never, {} as never)), /9\.000\.000/)
  files.markReviewed(space.id, vi.id, 'u1')
  assert.deepEqual([...files.hiddenPaths(space.id, member)], ['hr/luong.txt'])
})
