import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-memory-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const memory = await import('./memory.ts')
const glossary = await import('./glossary.ts')
const store = await import('./store.ts')

type User = Parameters<typeof memory.savePersonal>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({ id, username: `u${id}`, role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role } })
const says = (terms: object[]) => async () => JSON.stringify({ terms })

test('a preference is told only while its owner is the one writing', () => {
  const [mai, minh] = [person(1, 500), person(2, 500)]
  memory.savePersonal(mai, 'Answer with the conclusion first')
  memory.savePersonal(minh, 'Amounts in Vietnamese dong')
  const thread = store.createThread(mai.id, 'shared', 'm', 'desk')
  store.addParticipant(thread.id, mai.id, mai.username)
  store.addParticipant(thread.id, minh.id, minh.username)
  store.setSpeaker(thread.id, mai.id)
  const first = memory.memoryContext(thread, 500)!
  assert.match(first, /"u1"[\s\S]*conclusion first/)
  assert.doesNotMatch(first, /dong/)
  store.setSpeaker(thread.id, minh.id)
  const second = memory.memoryContext(thread, 500)!
  assert.match(second, /"u2"[\s\S]*dong/)
  assert.doesNotMatch(second, /conclusion/)
  store.setSpeaker(thread.id, 3)
  assert.equal(memory.memoryContext(thread, 500), undefined, 'someone without a memory gets nobody else’s')
})

test('only an admin writes the team’s memory, and it reaches only that team', async () => {
  const [admin, member] = [person(11, 510, 'admin'), person(12, 510)]
  await assert.rejects(memory.saveTeam(member, 'x', undefined, says([])), /admins/)
  await memory.saveTeam(admin, 'We call the tool room Kho A', '', says([]))
  const thread = store.createThread(member.id, 't', 'm')
  assert.match(memory.memoryContext(thread, 510)!, /Kho A/)
  assert.equal(memory.memoryContext(thread, 511), undefined)
  await assert.rejects(memory.saveTeam(admin, 'other', '', says([])), /changed meanwhile/, 'an edit made on an older text is refused')
  assert.equal(memory.teamMemory(510), 'We call the tool room Kho A')
})

test('the team’s terms follow its paragraph, and terms people wrote stay as they are', async () => {
  const admin = person(21, 520, 'admin')
  const [own] = glossary.setGlossary(520, [{ forms: { vi: 'Giám đốc', zh: '总监' }, note: '' }])
  await memory.saveTeam(admin, 'one', undefined, says([{ forms: { vi: 'giám đốc', zh: '经理' }, note: '' }, { forms: { vi: 'Phiếu chi', zh: '付款单' }, note: 'pays cash' }]))
  const [kept, slip] = glossary.ownGlossary(520)
  assert.deepEqual(kept, own, 'a found term does not replace one a person wrote')
  assert.deepEqual([slip!.forms, slip!.from], [{ vi: 'Phiếu chi', zh: '付款单' }, 'memory'])
  await memory.saveTeam(admin, 'two', undefined, says([{ forms: { vi: 'Phiếu chi', zh: '付款单', en: 'Payment slip' }, note: '' }]))
  assert.equal(glossary.ownGlossary(520)[1]!.id, slip!.id, 'the same term keeps its id, so its translations stay')
  const failed = await memory.saveTeam(admin, 'three', undefined, async () => { throw new Error('down') })
  assert.deepEqual([failed.terms_ready, memory.teamMemory(520), glossary.ownGlossary(520).length], [false, 'three', 2], 'the paragraph is saved and no term is lost')
  await memory.saveTeam(admin, '', undefined, says([{ forms: { vi: 'x' } }]))
  assert.deepEqual(glossary.ownGlossary(520), [own], 'an empty memory takes its terms with it')
})

test('an offer is saved once, by the person it was made to', async () => {
  const [mai, minh, admin] = [person(31, 530), person(32, 530), person(33, 530, 'admin')]
  memory.savePersonal(mai, 'Amounts in US dollars\nShort answers')
  const id = memory.offerMemory(mai.id, { text: 'Amounts in Vietnamese dong', replaces: 'Amounts in US dollars' })
  assert.equal(memory.personalMemory(mai.id), 'Amounts in US dollars\nShort answers', 'offering remembers nothing')
  await assert.rejects(memory.decideOffer(minh, id, 'mine'), /not found/)
  await assert.rejects(memory.decideOffer(mai, id, 'team'), /admins/)
  assert.equal((await memory.decideOffer(mai, id, 'mine')).state, 'mine')
  assert.equal(memory.personalMemory(mai.id), 'Amounts in Vietnamese dong\nShort answers')
  await assert.rejects(memory.decideOffer(mai, id, 'dismissed'), /already/)

  const full = memory.offerMemory(minh.id, { text: 'One more' })
  memory.savePersonal(minh, 'x'.repeat(memory.MAX_PERSONAL))
  await assert.rejects(memory.decideOffer(minh, full, 'mine'), /longer/)
  assert.equal(memory.findOffer(minh, full).state, 'waiting', 'a refused save can be tried again')

  const shared = memory.offerMemory(admin.id, { text: 'Dates as day/month', team: true })
  await memory.decideOffer(admin, shared, 'team', says([]))
  assert.equal(memory.teamMemory(530), 'Dates as day/month')
  assert.equal(memory.personalMemory(admin.id), '')
})
