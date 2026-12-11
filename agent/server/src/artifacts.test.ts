import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.AGENT_DATA_DIR = mkdtempSync(join(tmpdir(), 'agent-artifacts-'))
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
  assert.equal(summary, 'db: PostgreSQL; why: JSON support; “Which database?”: Production only')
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
