import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'agent-artifacts-'))
const artifacts = await import('./artifacts.ts')

const DECISION = `<section id="pick"><p>Which database?</p>
<og-choice name="db"><og-option value="pg" recommended>PostgreSQL</og-option><og-option value="sqlite">SQLite</og-option></og-choice>
<og-text name="why"></og-text><og-submit></og-submit></section>`

test('edits apply all or none, and each old text must occur exactly once', () => {
  assert.equal(artifacts.applyEdits('a b c', [{ old: 'b', new: 'B' }, { old: 'c', new: 'C' }]), 'a B C')
  assert.throws(() => artifacts.applyEdits('a b b', [{ old: 'b', new: 'B' }]), /more than once/)
  assert.throws(() => artifacts.applyEdits('a b c', [{ old: 'b', new: 'B' }, { old: 'x', new: 'X' }]), /not found/)
})

test('an update from a stale version is refused with the newest HTML', () => {
  artifacts.publishArtifact('t1', { name: 'notes', title: 'Notes', kind: 'report', html: '<p>one</p>' })
  const second = artifacts.publishArtifact('t1', { name: 'notes', edits: [{ old: 'one', new: 'two' }], baseVersion: 1 })
  assert.equal(second.version, 2)
  assert.equal(second.title, 'Notes')
  assert.throws(
    () => artifacts.publishArtifact('t1', { name: 'notes', html: '<p>three</p>', baseVersion: 1 }),
    (error: Error) => /newest version is 2/.test(error.message) && error.message.includes('<p>two</p>')
  )
  assert.equal(artifacts.readArtifact('t1', 'notes')?.html, '<p>two</p>')
  assert.equal(artifacts.readArtifact('t1', 'notes', 1)?.record.state, 'closed')
})

test('a conversation has one plan, and names follow the pattern', () => {
  artifacts.publishArtifact('t2', { name: 'plan', title: 'Plan', kind: 'plan', html: '<p>x</p>' })
  assert.throws(() => artifacts.publishArtifact('t2', { name: 'plan-b', title: 'B', kind: 'plan', html: '<p>y</p>' }), /one plan/)
  assert.throws(() => artifacts.publishArtifact('t2', { name: 'Bad Name', title: 'B', kind: 'report', html: '<p>y</p>' }), /name/)
})

test('waiting needs controls, and an answer is checked against them', () => {
  const plain = artifacts.publishArtifact('t3', { name: 'r', title: 'R', kind: 'report', html: '<p>x</p>', wait: true })
  assert.equal(plain.wait, false)
  const decision = artifacts.publishArtifact('t3', { name: 'db', title: 'DB', kind: 'decision', html: DECISION, wait: true })
  assert.equal(decision.wait, true)
  const approval = artifacts.publishArtifact('t3', {
    name: 'go', title: 'Go?', kind: 'decision', wait: true,
    html: '<og-action value="approve">Approve</og-action><og-action value="reject">Reject</og-action>',
  })
  assert.equal(approval.wait, true)
  assert.throws(() => artifacts.respondToArtifact('t3', 'go', { version: 1, values: {}, comments: [], action: 'ship' }), /empty/)
  assert.equal(artifacts.respondToArtifact('t3', 'go', { version: 1, values: {}, comments: [], action: 'approve' }).summary, 'approve')
  assert.deepEqual(artifacts.waitingArtifacts('t3').map((record) => record.name), ['db'])

  assert.throws(() => artifacts.respondToArtifact('t3', 'db', { version: 1, values: { db: 'mysql' }, comments: [] }), /not an option/)
  assert.throws(() => artifacts.respondToArtifact('t3', 'db', { version: 1, values: { db: ['pg', 'sqlite'] }, comments: [] }), /one choice/)
  assert.throws(() => artifacts.respondToArtifact('t3', 'db', { version: 1, values: {}, comments: [] }), /empty/)

  const { record, summary, message } = artifacts.respondToArtifact('t3', 'db', {
    version: 1,
    values: { db: 'pg', why: 'JSON support', ignored: 'x' },
    comments: [{ anchor: 'pick', quote: 'Which database?', text: 'Production only' }],
  })
  assert.equal(record.state, 'answered')
  assert.deepEqual(record.response?.values, { db: 'pg', why: 'JSON support' })
  assert.equal(summary, 'PostgreSQL; JSON support; “Which database?”: Production only')
  assert.match(message, /ended waiting on it/)
  assert.deepEqual(artifacts.waitingArtifacts('t3'), [])
  assert.throws(() => artifacts.respondToArtifact('t3', 'db', { version: 1, values: { db: 'pg' }, comments: [] }), /no longer open/)
})

test('an ask_user question answers with the chosen label, or free text', () => {
  const html = artifacts.askHtml('Ship <now>?', ['Yes', 'Later'], 0, true)
  assert.match(html, /Ship &lt;now&gt;\?/)
  artifacts.publishArtifact('t4', { name: 'ask-1', title: 'Ship?', kind: 'decision', html, wait: true })
  const choice = artifacts.respondToArtifact('t4', 'ask-1', { version: 1, values: { answer: '2', note: 'after QA' }, comments: [] })
  assert.equal(choice.summary, 'Later — after QA')
  assert.equal(choice.message, 'The user answered your question "Ship?": Later — after QA')

  artifacts.publishArtifact('t4', { name: 'ask-2', title: 'Name?', kind: 'decision', html: artifacts.askHtml('Name?', []), wait: true })
  assert.equal(artifacts.nextAskName('t4'), 'ask-3')
  const free = artifacts.respondToArtifact('t4', 'ask-2', { version: 1, values: { answer: 'Mai' }, comments: [] })
  assert.equal(free.summary, 'Mai')
})

const box = await import('./box.ts')
const spaces = await import('./spaces.ts')
const store = await import('./store.ts')
const manager: Parameters<typeof spaces.getSpace>[0] = {
  id: 1, username: 'Lan', role: 1, group: 'default',
  workspace: { id: 10, name: 'Team', short_name: 'team', status: 1, role: 'member' },
}
const requester = { ...manager, id: 2, username: 'Mai' }
const offer = { name: 'review', title: 'Review', kind: 'decision', html: '<p>Ready?</p>', wait: true, boxActions: ['complete'] }
const answer = { version: 1, values: {}, comments: [], boxAction: 'complete' }

function reviewTask() {
  const space = spaces.createSpace(manager, { name: 'Purchasing' })
  const thread = store.createThread(requester.id, 'Order', 'm', space.id)
  const task = box.startTask(thread, space, { id: requester.id, name: requester.username })
  return { id: thread.id, task, space }
}

test('only an explicit bound action from an authorized person moves the current task once', () => {
  const { id, task } = reviewTask()
  assert.throws(() => artifacts.publishArtifact('private', offer), /Space task/)
  assert.throws(() => artifacts.publishArtifact(id, { ...offer, kind: 'report' }), /requires a decision/)
  assert.throws(() => artifacts.publishArtifact(id, { ...offer, boxActions: ['resume'] }), /current stage/)
  const published = artifacts.publishArtifact(id, offer)
  assert.equal(published.wait, true)
  assert.equal(published.decision?.taskVersion, task.version)
  assert.equal(artifacts.readArtifact(id, 'review', 1, requester)?.record.decision?.actions[0]?.allowed, false)
  assert.equal(artifacts.readArtifact(id, 'review', 1, manager)?.record.decision?.actions[0]?.allowed, true)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', { ...answer, by: { id: 1, name: 'Lan' } }), /choose one/)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', answer, requester), /cannot take/)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', { ...answer, boxAction: 'wait' }, manager), /not offered/)
  assert.equal(artifacts.readArtifact(id, 'review')?.record.state, 'open')
  assert.equal(box.findTask(id)?.stage, 'open')
  const result = artifacts.respondToArtifact(id, 'review', answer, manager)
  assert.equal(result.record.response?.boxAction, 'complete')
  assert.equal(result.record.response?.by?.id, manager.id)
  assert.equal(result.summary, `Mark done → Done · #${task.number} Order`)
  assert.equal(result.applied?.task.stage, 'done')
  assert.match(result.message, /already took/)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', answer, manager), /no longer open/)
  assert.deepEqual(box.taskEvents(id).map((event) => event.action), ['create', 'complete'])
})

test('HTML actions never execute a Box action, even when the ID matches', () => {
  const { id } = reviewTask()
  artifacts.publishArtifact(id, { ...offer, html: '<og-action value="complete">OK</og-action>' })
  const response = artifacts.respondToArtifact(id, 'review', { version: 1, values: {}, comments: [], action: 'complete' }, manager)
  assert.equal(response.summary, 'complete')
  assert.equal(response.applied, undefined)
  assert.equal(box.findTask(id)?.stage, 'open')
})

test('Box notes must come from a person, and failed answer writes roll back the entire action', () => {
  const { id } = reviewTask()
  artifacts.publishArtifact(id, { ...offer, boxActions: ['cancel'] })
  const cancel = { ...answer, boxAction: 'cancel', values: { note: 'not a Box note' } }
  assert.throws(() => artifacts.respondToArtifact(id, 'review', cancel, requester), /needs a note/)
  const input = { ...cancel, boxNote: 'Already ordered' }
  store.db().exec(`CREATE TEMP TRIGGER reject_answer BEFORE UPDATE OF response ON artifacts BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
  try {
    assert.throws(() => artifacts.respondToArtifact(id, 'review', input, requester), /write failed/)
  } finally {
    store.db().exec('DROP TRIGGER reject_answer')
  }
  assert.equal(box.findTask(id)?.stage, 'open')
  assert.equal(artifacts.readArtifact(id, 'review')?.record.state, 'open')
  assert.deepEqual(box.taskEvents(id).map((event) => event.action), ['create'])
  artifacts.respondToArtifact(id, 'review', input, requester)
  assert.match(box.taskEvents(id).at(-1)!.detail, /Already ordered/)
})

test('an edited task, replaced artifact, changed Box or missing fields prevents action', () => {
  const { id, space, task } = reviewTask()
  artifacts.publishArtifact(id, offer)
  box.editTask(manager, space, task, { due_date: '2028-02-15' }, task.version)
  assert.equal(artifacts.readArtifact(id, 'review', 1, manager)?.record.decision?.stale, true)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', answer, manager), /task changed/)
  artifacts.publishArtifact(id, offer)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', answer, manager), /no longer open/)
  const draft = box.draftBox(space.id, {
    ...box.DEFAULT_BOX, fields: [{ id: 'quote', label: 'Quote', type: 'text' }],
    actions: box.DEFAULT_BOX.actions.map((action) => action.id === 'complete' ? { ...action, requires: ['quote'] } : action),
  }, { name: 'Lan', via: 'user' })
  box.decideBox(manager, space, draft.version, true)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', { ...answer, version: 2 }, manager), /Box changed/)
  const latest = artifacts.publishArtifact(id, offer)
  assert.deepEqual(latest.decision?.actions[0]?.missing, ['Quote'])
  assert.throws(() => artifacts.respondToArtifact(id, 'review', { ...answer, version: 3, values: { quote: 'x' } }, manager), /fill in first: Quote/)
  assert.equal(box.findTask(id)?.stage, 'open')
  assert.equal(artifacts.readArtifact(id, 'review')?.record.state, 'open')
})

test('the bound follow-up creates exactly one draft in the advertised Space', () => {
  const { id, space } = reviewTask()
  const target = spaces.createSpace(manager, { name: 'Warehouse' })
  const draft = box.draftBox(space.id, {
    ...box.DEFAULT_BOX,
    actions: box.DEFAULT_BOX.actions.map((action) => action.id === 'complete' ? { ...action, then: { space: target.id } } : action),
  }, { name: 'Lan', via: 'user' })
  box.decideBox(manager, space, draft.version, true)
  const published = artifacts.publishArtifact(id, offer)
  assert.equal(published.decision?.actions[0]?.then?.name, target.name)
  artifacts.respondToArtifact(id, 'review', answer, manager)
  assert.throws(() => artifacts.respondToArtifact(id, 'review', answer, manager), /no longer open/)
  assert.deepEqual(box.spaceTasks(target.id).map((task) => task.stage), [box.DRAFT])
  assert.deepEqual(box.taskEvents(id).map((event) => event.action), ['create', 'complete', 'follow_up'])
})

test('notes alone ask for the next version and approve nothing', () => {
  artifacts.publishArtifact('t9', { name: 'move', title: 'Move plan', kind: 'plan', html: '<section id="when"><p>Move in May</p></section><og-action value="approve">Approve</og-action>' })
  const { message } = artifacts.respondToArtifact('t9', 'move', { version: 1, values: {}, comments: [{ anchor: 'when', quote: 'Move in May', text: 'June' }] })
  assert.match(message, /approved nothing[\s\S]*next version[\s\S]*June/)
})
