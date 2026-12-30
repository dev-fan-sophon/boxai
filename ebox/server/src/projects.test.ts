import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-projects-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const store = await import('./store.ts')
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const projects = await import('./projects.ts')
const many = await import('./project-tasks.ts')
const { findTemplate } = await import('./templates.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace = 10): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role: 'member' },
})

function recruitingDesk(manager: User) {
  const space = spaces.createSpace(manager, { name: 'Hiring' })
  const draft = box.draftBox(space.id, findTemplate('recruiting')!.box('en'), { name: manager.username, via: 'user' })
  box.decideBox(manager, space, draft.version, true)
  return space
}

/** A candidate task moved to Interview with its rating filled, ready for the review step. */
function interviewing(space: ReturnType<typeof spaces.createSpace>, manager: User, requester: User, title: string) {
  const thread = store.createThread(requester.id, title, 'm', space.id)
  store.addParticipant(thread.id, requester.id, requester.username)
  let task = box.startTask(thread, space, { id: requester.id, name: requester.username })
  task = box.editTask(manager, space, task, { fields: { position: 'Sales', cv: { file: 'f1', name: 'cv.pdf' }, score: 'Good' } }, task.version)
  return box.act(manager, space, task, 'invite', task.version, '')
}

test('a project gives its people their roles on its own tasks only', () => {
  const manager = person(1)
  const requester = person(2)
  const interviewer = person(5)
  const owner = person(6)
  const space = recruitingDesk(manager)
  const rules = { roles: ['hr', 'interviewer'], team: [1, 2, 5, 6] }
  assert.throws(() => projects.createProject(space, owner.id, { title: 'x', people: [{ user_id: 5, role: 'director' }] }, rules), /tracker's roles/)
  const project = projects.createProject(space, manager.id, { title: 'Hire 5 local sales staff', target: 5, people: [{ user_id: 6, role: 'owner' }, { user_id: 5, role: 'interviewer' }] }, rules)
  assert.deepEqual(projects.projectOwners(project.id), [6])
  assert.deepEqual(projects.projectRoles(project.id, 5), ['interviewer'])

  const inside = interviewing(space, manager, requester, 'A')
  projects.setTaskProject(inside.thread_id, project.id)
  const task = box.findTask(inside.thread_id)!
  const outside = interviewing(space, manager, requester, 'B')
  assert.equal(task.project_id, project.id)

  const ids = (user: User, item: typeof task) => box.allowedActions(user, space, item).map((action) => action.id)
  assert.ok(ids(interviewer, task).includes('review'), 'the project’s interviewer reviews its candidates')
  assert.ok(!ids(interviewer, outside).includes('review'), 'but not candidates outside the project')
  assert.ok(ids(owner, task).includes('review'), 'its owner counts as every role an action names')
  assert.ok(!ids(owner, outside).includes('review'))
  assert.ok(!ids(owner, task).includes('hire'), 'owning a project does not make someone the desk’s manager')
  assert.ok(box.taskAudience(task).includes(5), 'the interviewer hears when a candidate waits for their review')
  assert.ok(!box.taskAudience(outside).includes(5))

  const reviewed = box.act(interviewer, space, task, 'review', task.version, 'Strong closer')
  assert.equal(reviewed.stage, 'decision')
  assert.throws(() => box.act(interviewer, space, outside, 'review', outside.version, 'x'), box.BoxProblem)
})

test('progress counts a project’s tasks by stage and its done stage against the target', () => {
  const definition = findTemplate('recruiting')!.box('en')
  const tasks = [
    { stage: 'hired', project_id: 'p' },
    { stage: 'hired', project_id: 'p' },
    { stage: 'interview', project_id: 'p' },
    { stage: 'rejected', project_id: 'p' },
    { stage: 'draft', project_id: 'p' },
    { stage: 'hired', project_id: 'other' },
    { stage: 'applied', project_id: null },
  ]
  const progress = projects.projectProgress(definition, { id: 'p', target: 5 }, tasks)
  assert.equal(progress.done_stage, 'hired')
  assert.equal(progress.done, 2)
  assert.equal(progress.open, 1)
  assert.equal(progress.total, 4, 'drafts are counted apart')
  assert.equal(progress.drafts, 1)
  assert.equal(progress.ratio, 0.4)
  assert.deepEqual(Object.fromEntries(progress.stages.map((stage) => [stage.id, stage.count])), { applied: 0, interview: 1, decision: 0, hired: 2, rejected: 1 })
  assert.equal(projects.projectProgress(definition, { id: 'p', target: null }, tasks).ratio, null)
  assert.equal(projects.projectProgress(definition, { id: 'p', target: 1 }, tasks).ratio, 1, 'passing the target caps at done')
})

test('five positions in one request become five projects, and asking again adds none', () => {
  const manager = person(41, 40)
  const space = recruitingDesk(manager)
  const names = ['Kế toán', 'Thủ kho', 'QC', 'Lái xe', 'Bảo vệ']
  const first = many.startProjects(manager, space, names.map((title) => ({ title, target: title === 'QC' ? 3 : undefined })), 'm')
  assert.deepEqual(first.list.map((project) => [project.title, project.target]), names.map((title) => [title, title === 'QC' ? 3 : null]))
  const again = many.startProjects(manager, space, [{ title: 'kế  toán' }, { title: 'Tổ trưởng' }], 'm')
  assert.deepEqual([again.list.map((project) => project.title), again.known.map((project) => project.title)], [['Tổ trưởng'], ['Kế toán']])
  assert.throws(() => many.startProjects(manager, space, [{ title: 'Nhân sự', tasks: ['Đăng tin'] }], 'm'), /every task is a person/)
  assert.throws(() => many.startProjects(manager, space, [{ title: 'Hàn' }, { title: 'Sơn', target: -1 }], 'm'), /target/)
  assert.equal(projects.listProjects(space.id).length, 6, 'one bad entry makes none of them')
  assert.equal(box.spaceTasks(space.id).length, 0, 'a position is not counted as a candidate')
})

test('tasks added together belong to the project; where others approve they are drafts', () => {
  const manager = person(51, 50)
  const hiring = recruitingDesk(manager)
  const position = projects.createProject(hiring, manager.id, { title: 'QC' }, { roles: [], team: [] })
  const { added } = many.addProjectTasks(manager, hiring, position, ['An', ' An ', '', 'Bình'], 'm', 'user')
  assert.deepEqual(added.map((task) => [task.title, task.draft, box.findTask(task.thread_id)!.project_id]), [['An', false, position.id], ['Bình', false, position.id]])
  assert.deepEqual(many.addProjectTasks(manager, hiring, position, ['bình', 'Chi'], 'm', 'user').known, ['bình'])

  const buying = spaces.createSpace(manager, { name: 'Buying' })
  const draft = box.draftBox(buying.id, findTemplate('purchasing')!.box('en'), { name: manager.username, via: 'user' })
  box.decideBox(manager, buying, draft.version, true)
  const fitOut = many.startProjects(manager, buying, [{ title: 'New office', tasks: ['Desks', 'Chairs'] }], 'm')
  assert.deepEqual(fitOut.tasks!.added.map((task) => box.findTask(task.thread_id)!.stage), ['draft', 'draft'], 'an empty request never reaches an approver')
  assert.throws(() => many.addProjectTasks(person(52, 51), buying, fitOut.list[0]!, ['x'], 'm', 'user'), /only view/)
})
