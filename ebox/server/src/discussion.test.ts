import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { GatewayUser } from './gateway.ts'

const dir = mkdtempSync(join(tmpdir(), 'ebox-discussion-'))
process.env.EBOX_DATA_DIR = dir
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const { addAgent } = await import('./agents.ts')
const attachments = await import('./attachments.ts')
const box = await import('./box.ts')
const discussion = await import('./discussion.ts')
const runtime = await import('./runtime.ts')
const { searchThreads } = await import('./search.ts')
const { setBoxRoles } = box
const { canWrite, setDirect } = await import('./spaces.ts')
const files = await import('./space-files.ts')
const store = await import('./store.ts')
const { withdrawFile } = await import('./withdraw.ts')
after(async () => {
  await runtime.closeAll()
  rmSync(dir, { recursive: true, force: true })
})

const person = (id: number, username: string, role: 'admin' | 'member' = 'member'): GatewayUser => ({ id, username, role: 1, group: 'default', workspace: { id: 1, role, name: 'T', short_name: 't', status: 1 } })
const [boss, an, binh, director] = [person(1, 'boss', 'admin'), person(2, 'An'), person(3, 'Bình'), person(4, 'director')]
const purchasing = addAgent(boss, 'purchasing')
const expenses = addAgent(boss, 'expenses')

/** Every model request, and a model that always answers the same. */
const requests: string[] = []
globalThis.fetch = async (url, init) => {
  requests.push(await new Request(url, init).text())
  const chunk = { choices: [{ index: 0, delta: { role: 'assistant', content: 'Đã đọc.' }, finish_reason: 'stop' }] }
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
}

const talk = (user: GatewayUser, desk: typeof purchasing, title = 'talk') => {
  const thread = store.createThread(user.id, title, 'm', desk.id)
  store.addParticipant(thread.id, user.id, user.username)
  return thread
}
const upload = async (user: GatewayUser, name: string, body: string) => {
  const sent = await attachments.addAttachment(user, new File([body], name, { type: 'text/plain' }))
  while (attachments.findAttachment(sent.id)!.status === 'processing') await new Promise((resolve) => setTimeout(resolve, 5))
  return attachments.findAttachment(sent.id)!
}
const say = async (user: GatewayUser, thread: ReturnType<typeof talk>, text: string, sent: Awaited<ReturnType<typeof upload>>[] = []) => {
  attachments.shareWithThread(thread.id, sent.map((file) => file.id))
  await runtime.submit(
    thread,
    {
      content: [{ type: 'text', text }, ...(await attachments.attachmentContent(sent))],
      requestId: crypto.randomUUID(),
      entry: { kind: 'boxai.user', data: { text, attachments: sent.map(attachments.viewOf) } },
    },
    user.id
  )
  await runtime.finalAnswer(thread)
}

test('a discussion is in no tracker until it is submitted, and can go back until someone decides', () => {
  const thread = talk(an, purchasing)
  assert.equal(box.findTask(thread.id), undefined)
  assert.throws(() => discussion.submitRequest(an, purchasing, thread), /nothing is prepared/)
  discussion.prepareRequest(thread, purchasing, { title: '10 ghế', fields: { amount: 15_000_000 } })
  const card = discussion.requestView(an, purchasing, thread)!
  assert.deepEqual([card.title, card.missing], ['10 ghế', ['Báo giá']], 'the card names what approval still needs')
  assert.equal(box.spaceTasks(purchasing.id).length, 0, 'a prepared card is not a request yet')

  const task = discussion.submitRequest(an, purchasing, thread)
  assert.deepEqual([task.stage, task.requester_id, task.fields.amount], ['submitted', an.id, 15_000_000])
  assert.equal(discussion.requestView(an, purchasing, thread), null)
  assert.throws(() => box.returnTask(binh, purchasing, task, task.version), /no longer/, 'not someone else’s to take back')
  box.returnTask(an, purchasing, task, task.version)
  assert.equal(box.findTask(thread.id), undefined)

  const other = talk(binh, purchasing)
  discussion.prepareRequest(other, purchasing, { title: 'giấy', fields: {} })
  assert.equal(discussion.submitRequest(binh, purchasing, other).number, task.number + 1, 'a number once given is not given to another matter')
  discussion.prepareRequest(thread, purchasing, { title: '12 ghế', fields: { amount: 18_000_000, quote: { missing: 'na' } } })
  const again = discussion.submitRequest(an, purchasing, thread)
  assert.equal(again.number, task.number)
  const approved = box.act(boss, purchasing, again, 'approve', again.version, '')
  assert.equal(box.canReturn(an, purchasing, approved), false)
  assert.equal(box.canReturn(boss, purchasing, approved), false, 'an approval is a record, even for a manager')
})

test('a desk with a step for sending moves a complete request to its approver, and an incomplete one waits there', () => {
  const culture = addAgent(boss, 'culture')
  const thread = talk(an, culture)
  discussion.prepareRequest(thread, culture, { title: 'Tất niên', fields: { amount: 5_000_000 } })
  assert.equal(discussion.submitRequest(an, culture, thread).stage, 'idea')
  const kind = box.boxOf(culture.id).definition.fields.find((field) => field.id === 'kind')!.options![0]!
  const full = talk(an, culture)
  discussion.prepareRequest(full, culture, { title: 'Tất niên', fields: { kind, amount: 5_000_000 } })
  assert.equal(discussion.submitRequest(an, culture, full).stage, 'approval')
})

test('an expense is submitted from another conversation once complete, and only its people and approvers see it', async () => {
  const chat = store.createThread(an.id, 'private', 'm')
  const kind = box.boxOf(expenses.id).definition.fields.find((field) => field.id === 'kind')!.options![1]!
  const fields = { kind, amount: 25_000_000, date: '2026-12-20' }
  const short = discussion.fileRequest(an, expenses, chat, { title: 'Taxi', fields })
  assert.deepEqual([short.task, short.missing], [null, ['Hóa đơn']])

  await upload(an, 'taxi.txt', 'Taxi 25.000.000')
  setBoxRoles(expenses.id, director.id, ['director'])
  const { task, thread } = discussion.fileRequest(an, expenses, chat, { title: 'Taxi', fields: { ...fields, invoice: 'taxi.txt' } })
  assert.equal(task?.stage, 'requested')
  assert.notEqual(thread.id, chat.id)
  assert.deepEqual([an, director, boss, binh].map((user) => box.canSeeConversation(user, expenses, thread.id)), [true, true, true, false])
  assert.deepEqual(box.allowedActions(director, expenses, task!).map((action) => action.id), ['approve_large', 'reject'])
  const invoice = (task!.fields.invoice as { file: string }).file
  const kept = files.getSpaceFile(expenses.id, invoice)!
  assert.deepEqual([an, director, binh].map((user) => files.readable(kept, files.readerOf(expenses, user.id))), [true, true, false], 'the invoice is as private as the claim')
  assert.ok(files.hiddenPaths(expenses.id, files.readerOf(expenses, binh.id)).has(kept.path))

  setDirect(boss, expenses, false)
  const waiting = discussion.fileRequest(an, expenses, chat, { title: 'Taxi 2', fields: { ...fields, invoice: 'taxi.txt' } })
  assert.equal(waiting.task, null, 'an admin can have people look the card over first')
  assert.ok(discussion.preparedRequest(waiting.thread.id))
  assert.ok(canWrite(an, expenses))
})

test('a withdrawn file leaves the model, the folder, the fields, and search; one already decided on is only void', async () => {
  const thread = talk(an, purchasing, 'Ghế văn phòng')
  const [secret, quote] = [await upload(an, 'luong.txt', 'SALARY-SECRET-777'), await upload(an, 'baogia.txt', 'QUOTE-15M')]
  await say(an, thread, 'Xem giúp tôi', [secret, quote])
  assert.match(requests.at(-1)!, /SALARY-SECRET-777/)
  const kept = files.keepAttachment(an, purchasing, thread.id, secret)
  discussion.prepareRequest(thread, purchasing, { title: 'Ghế', fields: { amount: 1, quote: { file: kept.id, name: kept.path } } })
  assert.equal(searchThreads(an, 'luong.txt').length, 1)

  await assert.rejects(withdrawFile(binh, thread, { id: secret.id }), /only who sent/)
  assert.equal((await withdrawFile(an, thread, { name: 'luong.txt' })).voided, false)
  await say(an, thread, 'Còn báo giá thì sao?')
  assert.doesNotMatch(requests.at(-1)!, /SALARY-SECRET-777/)
  assert.match(requests.at(-1)!, /QUOTE-15M/, 'the other file in the same message stays')
  assert.equal(files.getSpaceFile(purchasing.id, kept.id), undefined)
  assert.equal(discussion.preparedRequest(thread.id)!.fields.quote, undefined)
  assert.equal(searchThreads(an, 'luong.txt').length, 0)
  assert.equal(attachments.findAttachment(secret.id)!.text, null)

  await withdrawFile(boss, thread, { id: quote.id })
  await say(an, thread, 'Và bây giờ?')
  assert.doesNotMatch(requests.at(-1)!, /SALARY-SECRET-777|QUOTE-15M/, 'a second withdrawal does not bring the first back')

  const decided = talk(an, purchasing, 'Bàn')
  const final = await upload(an, 'baogia2.txt', 'QUOTE-9M')
  await say(an, decided, 'Mua bàn', [final])
  const file = files.keepAttachment(an, purchasing, decided.id, final)
  discussion.prepareRequest(decided, purchasing, { title: 'Bàn', fields: { amount: 9_000_000, quote: { file: file.id, name: file.path } } })
  const task = discussion.submitRequest(an, purchasing, decided)
  box.act(boss, purchasing, task, 'approve', task.version, '')
  assert.equal((await withdrawFile(an, decided, { id: final.id })).voided, true)
  assert.ok(box.findTask(decided.id)!.fields.quote, 'the approved request keeps what it was approved on')
  assert.equal(files.getSpaceFile(purchasing.id, file.id)?.state, 'superseded')
  await say(an, decided, 'Nhắc lại báo giá')
  assert.doesNotMatch(requests.at(-1)!, /QUOTE-9M/)
})

test('search finds a conversation by title, number, words without tones, and never one the person may not open', async () => {
  const mine = talk(an, purchasing, 'Máy in')
  await say(an, mine, 'Tôi muốn xin nghỉ phép 请假 tuần sau')
  const ids = (user: GatewayUser, query: string) => searchThreads(user, query).map((found) => found.id)
  assert.deepEqual(ids(an, 'may in'), [mine.id])
  assert.deepEqual(ids(an, 'xin nghi phep'), [mine.id])
  assert.deepEqual(ids(binh, '请假'), [mine.id], 'the desk is open to the team')
  assert.match(searchThreads(an, 'xin nghi')[0]!.snippet!, /xin nghỉ/)
  const claim = talk(an, expenses, 'Taxi riêng')
  await say(an, claim, 'Khoản riêng tư')
  assert.deepEqual(ids(binh, 'rieng tu'), [])
  assert.deepEqual(ids(an, 'rieng tu'), [claim.id])
  const secret = store.createThread(an.id, 'Chuyện bí mật', 'm')
  assert.deepEqual([ids(an, 'bi mat'), ids(boss, 'bi mat')], [[secret.id], []], 'a private conversation is nobody else’s, admins included')
  discussion.prepareRequest(mine, purchasing, { title: 'Máy in', fields: {} })
  const { number } = discussion.submitRequest(an, purchasing, mine)
  assert.equal(ids(binh, `#${number}`)[0], mine.id)
})
