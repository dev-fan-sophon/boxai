import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { GatewayUser } from './gateway.ts'
import type { Space } from './spaces.ts'

const dir = mkdtempSync(join(tmpdir(), 'ebox-analysis-'))
after(() => rmSync(dir, { recursive: true, force: true }))
process.env.EBOX_DATA_DIR = dir
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'fixture'
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const files = await import('./space-files.ts')
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const records = await import('./records.ts')
const { createThread } = await import('./store.ts')
const { findTemplate } = await import('./templates.ts')
const user: GatewayUser = { id: 1, username: 'Lan', role: 1, group: 'default', workspace: { id: 1, role: 'member', name: 'T', short_name: 't', status: 1 } }

function desk(template: string) {
  const space = spaces.createSpace(user, { name: template })
  const draft = box.draftBox(space.id, findTemplate(template)!.box('vi'), { name: user.username, via: 'user' })
  box.decideBox(user, space, draft.version, true)
  return space
}

const calls: string[] = []
let response: Record<string, unknown>
globalThis.fetch = async (url, init) => {
  calls.push(await new Request(url, init).text())
  const chunk = { choices: [{ index: 0, delta: { role: 'assistant', content: JSON.stringify(response) }, finish_reason: 'stop' }] }
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
}

async function upload(space: Space, name: string, kind: string, fields: Record<string, string>, extra = {}, prefix = '') {
  const evidence = Object.entries(fields).map(([field, value]) => ({ field, value, quote: `${field}: ${value}` }))
  response = { kind, summary: name, evidence, ...extra }
  const text = prefix + evidence.map((e) => e.quote).join('\n')
  const added = await files.addSpaceFile(user, space, new File([text], name, { type: 'text/plain' }), '')
  await files.summarizeMissing()
  return files.getSpaceFile(space.id, added.id)!
}

test('a long CV creates one linked draft and grounded record, even after restart scans and a repeat CV', async () => {
  const space = desk('recruiting')
  const fields = { name: 'Minh', position: 'Bếp', phone: '090-123-4567', years: '3' }
  const before = calls.length
  const prefix = 'CV\n' + 'x'.repeat(112_000) + '\n'
  const cv = await upload(space, 'cv.txt', 'cv', fields, {}, prefix)
  await files.summarizeMissing()
  assert.equal(calls.length, before + 1)
  assert.match(calls.at(-1)!, /090-123-4567/)
  assert.equal(cv.facts?.coverage?.read, 96_000)
  assert.deepEqual(cv.facts?.evidence?.[0], { field: 'name', quote: 'name: Minh', line: 3, offset: prefix.length })
  const candidate = records.spaceRecords(space.id)[0]!
  assert.equal(candidate.state, 'draft')
  assert.deepEqual(candidate.values, {})
  assert.deepEqual(records.proposedValues(candidate), { ...fields, years: 3 })
  assert.equal(records.recordValues(user, space, candidate)[0]?.source, cv.id)
  const task = box.spaceTasks(space.id)[0]!
  assert.equal(task.stage, 'draft')
  assert.equal(task.record_id, candidate.id)
  assert.deepEqual(task.suggestion?.fields?.cv, { file: cv.id, name: cv.path })
  await upload(space, 'cv2.txt', 'cv', { ...fields, phone: '+84 901 234 567' })
  assert.equal(records.spaceRecords(space.id).length, 1)
  assert.equal(box.spaceTasks(space.id).length, 1)
  assert.equal(records.recordValues(user, space, candidate).length, 4)
})

test('private employee proposals need manager confirmation; invalid or invented evidence cannot create a record', async () => {
  const space = desk('onboarding')
  const fields = { name: 'Mai', code: 'NV01', salary: '9.000.000', start: '31/02/2026' }
  const bad = await upload(space, 'bad.txt', 'employee', fields, { evidence: [{ field: 'code', value: 'NV10', quote: 'code: NV01' }, { field: 'name', quote: 'not in file' }] })
  assert.equal(bad.facts?.evidence?.length, 1)
  assert.equal(records.spaceRecords(space.id).length, 0)
  const doc = await upload(space, 'employee.txt', 'employee', fields)
  assert.doesNotMatch(JSON.stringify(doc.facts), /9\.000\.000/)
  const employee = records.spaceRecords(space.id)[0]!
  const member = { ...user, id: 2 }
  assert.deepEqual(records.recordView(member, space, employee).proposed, { name: 'Mai', code: 'NV01' })
  assert.throws(() => records.confirmRecord(member, space, employee, true), /managers/)
  assert.equal(records.confirmRecord(user, space, employee, true)?.values.salary, 9_000_000)
  await upload(space, 'update.txt', 'contract', { ...fields, salary: '10.000.000' })
  assert.deepEqual(records.proposedValues(employee), { salary: 10_000_000 })
  assert.equal(records.findRecord(space.id, employee.id)?.values.salary, 9_000_000)
})

test('invoice proposes VND and evidence only, keeps a pending suggestion and flags duplicate purchases', async () => {
  const space = desk('purchasing')
  const purchase = (amount: number) => {
    const task = box.startTask(createThread(1, 'Buy', 'fixture', space.id), space, { id: 1, name: 'Lan' })
    return box.editTask(user, space, task, { fields: { amount, supplier: 'Lotus', invoice: { missing: 'unknown' } } }, task.version)
  }
  const task = purchase(500)
  const fields = { supplier: 'Lotus', amount: '1.500.000 VND', tax_code: '0123456789' }
  const bill = await upload(space, 'invoice.txt', 'invoice', fields)
  const pending = box.findTask(task.thread_id)!
  assert.deepEqual(pending.suggestion?.fields, { amount: 1_500_000, invoice: { file: bill.id, name: bill.path } })
  assert.equal(pending.fields.amount, 500)
  assert.equal(bill.facts?.checks?.find((c) => c.kind === 'amount')?.status, 'review')
  assert.equal(bill.facts?.checks?.find((c) => c.kind === 'supplier')?.status, 'match')
  assert.equal(records.proposedValues(records.spaceRecords(space.id)[0]!).name, 'Lotus')
  await upload(space, 'other.txt', 'quote', { ...fields, amount: '400 USD' })
  assert.deepEqual(box.findTask(task.thread_id)?.suggestion, pending.suggestion)
  purchase(1_500_000)
  const repeat = await upload(space, 'repeat.txt', 'invoice', fields)
  assert.ok(repeat.facts?.checks?.some((c) => c.kind === 'duplicate'))
  assert.equal(records.spaceRecords(space.id).length, 1)
})

test('a linked replacement checks a changed supplier but does not propose a foreign-currency total as VND', async () => {
  const space = desk('purchasing')
  const first = await upload(space, 'quote.txt', 'quote', { supplier: 'Apex' })
  const task = box.startTask(createThread(1, 'Buy', 'fixture', space.id), space, { id: 1, name: 'Lan' })
  box.editTask(user, space, task, { fields: { amount: 500, supplier: 'Apex', quote: { file: first.id, name: first.path } } }, task.version)
  const next = await upload(space, 'quote.txt', 'quote', { supplier: 'Lotus', amount: '400 USD' })
  assert.equal(next.facts?.checks?.find((c) => c.kind === 'supplier')?.status, 'review')
  assert.deepEqual(box.findTask(task.thread_id)?.suggestion?.fields, { supplier: 'Lotus', quote: { file: next.id, name: next.path } })
})

test('version and policy checks cite both sources, hide revoked policies and skip duplicate deadline work', async () => {
  const space = desk('contracts')
  const secret = await upload(space, 'private.txt', 'policy', { rule: 'secret-limit' })
  files.setAudience(space.id, secret.id, ['hr'])
  const policy = await upload(space, 'limit.txt', 'policy', { rule: 'Limit 10' })
  const due = { date: '2099-03-12', what: 'Ends' }
  const fields = { name: 'Lease', number: 'CT-9', value: '9 VND', expiry: '12/03/2099' }
  const old = await upload(space, 'lease.txt', 'contract', fields, { due_dates: [due, due] })
  const comparisons = [
    { id: old.id, quote: 'value: 12 VND', reference_quote: 'value: 9 VND', message: 'Amount increased' },
    { id: policy.id, quote: 'value: 12 VND', reference_quote: 'Limit 10', message: 'Exceeds limit' },
    { id: policy.id, quote: 'value: 12 VND', reference_quote: 'Limit 11', message: 'Wrong' },
    { id: secret.id, quote: 'value: 12 VND', reference_quote: 'secret-limit', message: 'Hidden' },
  ]
  const latest = await upload(space, 'lease.txt', 'contract', { ...fields, value: '12 VND' }, { comparisons, due_dates: [due] })
  assert.doesNotMatch(calls.at(-1)!, /secret-limit/)
  assert.match(calls.at(-1)!, /Limit 10/)
  assert.deepEqual(latest.facts?.checks?.filter((c) => c.reference).map((c) => [c.kind, c.reference?.line, c.evidence?.line]), [['version', 3, 3], ['policy', 1, 3]])
  files.setAudience(space.id, policy.id, ['hr'])
  assert.doesNotMatch(JSON.stringify(files.getSpaceFile(space.id, latest.id)), /Limit 10/)
  await upload(space, 'copy.txt', 'contract', fields, { due_dates: [due] })
  assert.equal(box.spaceTasks(space.id).length, 1)
  const record = records.spaceRecords(space.id)[0]!
  assert.equal(box.spaceTasks(space.id)[0]?.record_id, record.id)
  assert.equal(records.proposedValues(record).expiry, '2099-03-12')
  assert.throws(() => records.confirmRecord(user, space, record, true), /competing/)
})

test('opted-out uploads never backfill and restricted versions do not draft wider-visible work', async () => {
  const space = desk('contracts')
  const before = calls.length
  process.env.EBOX_SUMMARY_MODEL = 'off'
  const old = await upload(space, 'private.txt', 'contract', { number: 'CT9' })
  process.env.EBOX_SUMMARY_MODEL = 'fixture'
  await files.summarizeMissing()
  assert.equal(calls.length, before)
  files.setAudience(space.id, old.id, ['legal'])
  await upload(space, 'private.txt', 'contract', { number: 'CT9' }, { due_dates: [{ date: '2099-03-12', what: 'Ends' }] })
  assert.equal(box.spaceTasks(space.id).length, 0)
  assert.equal(records.spaceRecords(space.id).length, 0)
})

test('a file sent in a task is kept in the folder under the task number, as its versions, and starts no other work', async () => {
  const attachments = await import('./attachments.ts')
  const { boxTools } = await import('./tools/box.ts')
  const space = desk('recruiting')
  const task = box.startTask(createThread(1, 'Minh', 'fixture', space.id), space, { id: 1, name: 'Lan' })
  const send = async (body: string) => {
    const sent = await attachments.addAttachment(user, new File([body], 'cv.txt', { type: 'text/plain' }))
    while (attachments.findAttachment(sent.id)!.status === 'processing') await new Promise((resolve) => setTimeout(resolve, 5))
    attachments.shareWithThread(task.thread_id, [sent.id])
    return files.keepTaskAttachment(user, space, task.number, attachments.findAttachment(sent.id)!)
  }
  const fields = { name: 'Minh', position: 'Bếp', phone: '090-555-0000' }
  response = { kind: 'cv', summary: 'CV of Minh', evidence: Object.entries(fields).map(([field, value]) => ({ field, value, quote: `${field}: ${value}` })) }
  const body = Object.entries(fields).map(([field, value]) => `${field}: ${value}`).join('\n')
  const first = await send(body)
  assert.equal(first.path, `#${task.number} cv.txt`)
  await files.summarizeMissing()
  assert.equal(files.getSpaceFile(space.id, first.id)?.summary, 'CV of Minh', 'the folder shows what it says')
  assert.deepEqual(box.spaceTasks(space.id).map((item) => item.thread_id), [task.thread_id], 'the task it was sent in is its work')
  assert.equal(records.spaceRecords(space.id).length, 0)

  const again = await send(`${body}\nyears: 4`)
  assert.deepEqual([again.path, again.version], [first.path, 2], 'the same name in the same task is its next version')
  const other = box.startTask(createThread(1, 'An', 'fixture', space.id), space, { id: 1, name: 'Lan' })
  const elsewhere = await attachments.addAttachment(user, new File(['x'], 'cv.txt', { type: 'text/plain' }))
  assert.equal(files.keepTaskAttachment(user, space, other.number, elsewhere).version, 1, 'another task’s file of that name is another document')

  const suggest = boxTools({ id: task.thread_id, user_id: 1, model: 'fixture', space_id: space.id }).find((tool) => tool.name === 'suggest_task_change')!
  const missing = await suggest.execute({ fields: { cv: 'cv.txt' }, reason: 'sent in the task' } as never, undefined as never, {} as never)
  assert.match(JSON.stringify(missing), /No file at/)
  await suggest.execute({ fields: { cv: first.path }, reason: 'sent in the task' } as never, undefined as never, {} as never)
  assert.deepEqual(box.findTask(task.thread_id)?.suggestion?.fields, { cv: { file: again.id, name: again.path } }, 'a path fills a file field with its current version')
})

test('a read refused for lack of balance says why, waits, and resumes for its uploader once there is balance', async () => {
  const space = desk('contracts')
  // Reads earlier tests left queued finish before the gateway starts refusing.
  await files.summarizeMissing()
  const answer = globalThis.fetch
  globalThis.fetch = async () =>
    Response.json({ error: { message: "Your team's balance is used up.", type: 'boxai_error', code: 'insufficient_team_quota' } }, { status: 403 })
  const refused = await upload(space, 'lease.txt', 'contract', { landlord: 'An' })
  assert.deepEqual([refused.summary, refused.summary_state, refused.summary_problem], [null, 'unread', 'team_balance'])
  globalThis.fetch = async () => Response.json({ error: { message: 'bad gateway' } }, { status: 502 })
  const busy = await upload(space, 'notice.txt', 'other', { topic: 'Tet' })
  globalThis.fetch = answer
  assert.equal(busy.summary_problem, 'busy')

  await files.summarizeMissing()
  assert.equal(files.getSpaceFile(space.id, refused.id)?.summary_state, 'unread', 'a restart does not read it again by itself')
  assert.equal(files.resumeReading({ ...user, id: 2 }), 0, 'someone else coming back does not read it at their cost')

  response = { kind: 'contract', summary: 'Lease with An' }
  assert.equal(files.resumeReading(user), 1, 'only what waited for balance resumes')
  assert.equal(files.getSpaceFile(space.id, refused.id)?.summary_state, 'reading')
  await files.summarizeMissing()
  const read = files.getSpaceFile(space.id, refused.id)!
  assert.deepEqual([read.summary, read.summary_state, read.summary_problem], ['Lease with An', null, null])

  assert.equal(files.readAgain(user, space.id, busy.id)?.summary_state, 'reading', 'a person asks for the other one')
  await files.summarizeMissing()
  assert.equal(files.getSpaceFile(space.id, busy.id)?.summary, 'Lease with An')
})
