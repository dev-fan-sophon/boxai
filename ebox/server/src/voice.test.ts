import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { WebSocket as Socket } from 'ws'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-voice-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'

const { Hono } = await import('hono')
const { WebSocket } = await import('ws')
const { act, boxOf, decideBox, draftBox, findTask, spaceTasks, startTask } = await import('./box.ts')
const { interpretFace, Segments } = await import('./interpret.ts')
const { endMeeting, findMeeting, joinMeeting, meetingLines, meetingToDos, nameSpeaker, publishMeeting, readToDos, splitLanguages, startMeeting } = await import('./meetings.ts')
const { listSpaceFiles } = await import('./space-files.ts')
const { createSpace } = await import('./spaces.ts')
const { seeUser } = await import('./gateway.ts')
const { addParticipant, createThread } = await import('./store.ts')
const { myTasksTool } = await import('./tools/my-tasks.ts')
const { findTemplate } = await import('./templates.ts')
const { attachSockets, dictate, setVoiceFeatures, voiceFeatures } = await import('./voice.ts')
const { forSpeech, talk } = await import('./voice-call.ts')

const person = (id: number, username: string, role: 'admin' | 'member' = 'member') => ({
  id,
  username,
  role: 1,
  group: 'default',
  agent_allowed: true,
  workspace: { id: 70, name: 'T', short_name: 't', status: 1, role },
})
const lan = person(1, '林岚', 'admin')
const team = [
  { user_id: 1, username: '林岚', display_name: '林岚' },
  { user_id: 2, username: 'minhanh', display_name: 'Minh Anh' },
]

/** One end of a socket: what was sent through it, and a way to receive. */
class Line extends EventEmitter {
  readonly OPEN = 1
  readyState = 1
  sent: (Record<string, unknown> | Buffer | string)[] = []
  send(data: string | Buffer) {
    this.sent.push(typeof data === 'string' && data.startsWith('{') ? (JSON.parse(data) as Record<string, unknown>) : data)
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close')
  }
  json(message: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(message)), false)
  }
  audio(bytes: number, level = 8000) {
    const pcm = Buffer.alloc(bytes)
    for (let at = 0; at < bytes; at += 2) pcm.writeInt16LE(at % 4 === 0 ? level : -level, at)
    this.emit('message', pcm, true)
  }
  messages(type: string) {
    return this.sent.filter((item): item is Record<string, unknown> => typeof item === 'object' && !Buffer.isBuffer(item) && item.type === type)
  }
}
const pair = () => {
  const client = new Line()
  const upstream = new Line()
  return { client, upstream, page: client as unknown as Socket, connect: async () => upstream as unknown as Socket }
}
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
const SECOND = 48_000

test('dictation keeps what was spoken in order, though later turns may be recognized first', async () => {
  const { client, upstream, page, connect } = pair()
  const running = dictate(page, 1, { languages: ['vi'], keywords: ['Hòa Phát', 'Vinamilk'] }, connect)
  // Speech from before the model is ready is not lost.
  client.audio(SECOND)
  await running
  assert.equal(upstream.messages('input_audio_buffer.append').length, 0)
  upstream.json({ type: 'session.updated' })
  assert.equal(upstream.messages('input_audio_buffer.append').length, 1)
  for (let second = 0; second < 11; second += 1) client.audio(SECOND)
  assert.equal(upstream.messages('input_audio_buffer.commit').length, 0, 'no turn ends in the middle of speech')
  client.audio(SECOND, 0)
  assert.equal(upstream.messages('input_audio_buffer.commit').length, 1, 'a pause ends it')
  client.audio(SECOND)
  client.json({ type: 'done' })
  upstream.json({ type: 'input_audio_buffer.committed', item_id: 'a' })
  upstream.json({ type: 'input_audio_buffer.committed', item_id: 'b' })
  upstream.json({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'b', transcript: 'của Hòa Phát.' })
  const waiting = client.messages('text').at(-1)!
  assert.deepEqual([waiting.settled, waiting.live, waiting.settled_bytes], ['', 'của Hòa Phát.', 0])
  assert.equal(client.messages('done').length, 0)
  upstream.json({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Mua mười cái ghế' })
  const done = client.messages('done')[0]!
  assert.equal(done.text, 'Mua mười cái ghế của Hòa Phát.')
  assert.deepEqual(done.terms, ['Hòa Phát'])
  assert.equal(client.messages('text').at(-1)!.settled_bytes, 14 * SECOND)
})

test('a refused session says why, and a dropped one asks to try again', async () => {
  const refused = pair()
  await dictate(refused.page, 1, { languages: [], keywords: [] }, async () => {
    throw new Error('403: {"error":{"code":"insufficient_team_quota"}}')
  })
  assert.equal(refused.client.messages('problem')[0]?.problem, 'team_balance')
  const dropped = pair()
  await dictate(dropped.page, 1, { languages: [], keywords: [] }, dropped.connect)
  dropped.upstream.json({ type: 'session.updated' })
  dropped.upstream.close()
  assert.equal(dropped.client.messages('problem')[0]?.problem, 'busy')
})

const said = (speaker: string, language: string, text: string, is_final = true) => ({ text, is_final, speaker, language, translation_status: 'original' })
const meant = (speaker: string, language: string, text: string) => ({ text, is_final: true, speaker, language, translation_status: 'translation' })
const END = { text: '<end>', is_final: true }

test('lines follow who speaks, and a translation joins the words it translates', () => {
  const lines: { speaker: string; lang: string; text: string; translated: string }[] = []
  let live: { text: string }[] = []
  const segments = new Segments({ line: ({ at: _at, ...line }) => void lines.push(line), live: (now) => (live = now) })
  segments.take([said('1', 'vi', 'Chào'), said('1', 'vi', ' chị', false)])
  assert.equal(live[0]?.text, 'Chào chị')
  segments.take([said('1', 'vi', ' chị.')])
  // The next person starts before the first one's translation arrives.
  segments.take([said('2', 'zh', '你好。')])
  assert.equal(lines.length, 0)
  segments.take([meant('1', 'zh', '您好。')])
  assert.deepEqual(lines, [{ speaker: '1', lang: 'vi', text: 'Chào chị.', translated: '您好。' }])
  segments.take([meant('2', 'vi', 'Xin chào.'), END])
  assert.deepEqual(lines[1], { speaker: '2', lang: 'zh', text: '你好。', translated: 'Xin chào.' })
  assert.equal(live.length, 0)
  segments.take([said('1', 'vi', 'Còn')])
  segments.flush()
  assert.equal(lines[2]?.text, 'Còn')
})

test('two people on one phone get lines and speech, and nothing is stored', async () => {
  const { client, upstream, page, connect } = pair()
  await interpretFace(page, { id: 1, workspace: null }, { a: 'vi', b: 'zh', speak: true }, connect)
  assert.equal(upstream.sent.length, 1)
  assert.equal((upstream.sent[0] as Record<string, unknown>).voice, 'Daniel')
  client.audio(3200)
  assert.equal(upstream.sent.length, 1, 'sound from before the model is ready would arrive late')
  upstream.json({ ready: true })
  client.audio(3200)
  assert.equal(upstream.sent.length, 2)
  upstream.json({ audio: Buffer.from('pcm').toString('base64') })
  assert.ok(client.sent.some((item) => Buffer.isBuffer(item) && item.toString() === 'pcm'))
  upstream.json({ tokens: [said('', 'vi', 'Máy số 3 rò dầu.'), meant('', 'zh', '3号机漏油。'), END] })
  assert.deepEqual(client.messages('line')[0]?.line, { seq: 1, lang: 'vi', text: 'Máy số 3 rò dầu.', translated: '3号机漏油。' })
  client.json({ type: 'done' })
  assert.equal(upstream.sent.at(-1), '')
  upstream.json({ finished: true })
  assert.equal(client.messages('done').length, 1)
})

const desk = (name: string) => {
  const space = createSpace(lan, { name })
  const draft = draftBox(space.id, findTemplate('meetings')!.box('zh'), { name: lan.username, via: 'user' })
  decideBox(lan, space, draft.version, true)
  return space
}

test('a meeting becomes minutes the chair confirms, and each to-do becomes its owner’s task', async () => {
  const space = desk('会议纪要')
  const meeting = startMeeting(lan, space, { a: 'vi', b: 'zh' })
  assert.throws(() => startMeeting(lan, space, { a: 'vi', b: 'zh' }), /already going on/)
  const { client, upstream, page, connect } = pair()
  const guest = pair()
  joinMeeting(page, lan, meeting, 'zh', connect)
  joinMeeting(guest.page, person(2, 'minhanh'), meeting, 'vi', guest.connect)
  // Only the host's device records.
  guest.client.json({ type: 'record' })
  await tick()
  assert.equal(guest.upstream.sent.length, 0)
  client.json({ type: 'record' })
  await tick()
  upstream.json({ ready: true })
  assert.equal(guest.client.messages('recording').at(-1)?.recording, true)
  upstream.json({ tokens: [said('1', 'vi', 'Em sẽ thu đủ phiếu.'), meant('1', 'zh', '我会收齐加班单。'), END] })
  const line = client.messages('line')[0]!
  assert.deepEqual([line.lang, line.translated], ['zh', '我会收齐加班单。'])
  nameSpeaker(findMeeting(meeting.id)!, '1.1', { id: 2, name: 'Minh Anh' })

  const ended = endMeeting(meeting.id, async (_user, _model, _system, message) => {
    assert.match(message, /S1\.1 = Minh Anh/)
    assert.match(message, /S1\.1 \[vi\]: Em sẽ thu đủ phiếu\./)
    return '```json\n{"title":"加班单","summary":{"zh":"收齐加班单。","vi":"Thu đủ phiếu."},"decisions":["S1.1 月底前交齐"],"points":[],"todos":[{"id":"","who":"S1.1","what":"收齐加班单","due":"2026-12-28"},{"id":"","who":"王工","what":"修空调","due":""}]}\n```'
  })
  await tick()
  upstream.json({ finished: true })
  const review = await ended
  assert.equal(review.state, 'review')
  assert.equal(review.title, '加班单')
  const task = findTask(meeting.thread_id)!
  assert.equal(task.stage, 'confirm')
  assert.deepEqual(listSpaceFiles(space.id).map((file) => file.path.split('/')[1]).sort(), ['minutes.md', 'transcript.md'])
  assert.equal(meetingToDos(meeting.id).length, 2)
  assert.equal(spaceTasks(space.id).length, 1, 'nothing is handed out before the chair confirms')

  // A name given after the minutes were written still reaches the document people keep.
  nameSpeaker(findMeeting(meeting.id)!, '1.1', { id: 2, name: '明英' })
  assert.equal(publishMeeting(lan, space, meeting.thread_id, team)?.state, 'published')
  await tick()
  assert.deepEqual(listSpaceFiles(space.id).filter((file) => file.path.endsWith('/minutes.md')).map((file) => file.version), [2])
  const filed = findTask(meeting.thread_id)!.fields.minutes as { file: string }
  assert.equal(listSpaceFiles(space.id).find((file) => file.id === filed.file)?.version, 2)
  assert.equal(publishMeeting(lan, space, meeting.thread_id, team), undefined, 'a second tap hands out nothing')
  const todos = spaceTasks(space.id).filter((item) => item.thread_id !== meeting.thread_id)
  assert.deepEqual(todos.map((item) => [item.title, item.requester_id, item.due_at !== null]).sort(), [['修空调 (王工)', 1, false], ['收齐加班单', 2, true]].sort())
  assert.ok(boxOf(space.id).definition.actions.some((action) => action.id === 'finish'), 'its owner can finish it')
})

test('a meeting whose minutes fail keeps its words, and one without words leaves nothing', async () => {
  const space = desk('例会')
  const silent = startMeeting(lan, space, { a: 'vi', b: 'zh' })
  assert.equal((await endMeeting(silent.id)).state, 'empty')
  assert.equal(spaceTasks(space.id).length, 0)
  const meeting = startMeeting(lan, space, { a: 'vi', b: 'zh' })
  const { client, upstream, page, connect } = pair()
  joinMeeting(page, lan, meeting, 'zh', connect)
  client.json({ type: 'record' })
  await tick()
  upstream.json({ ready: true })
  upstream.json({ tokens: [said('1', 'zh', '开始。'), END] })
  const ended = endMeeting(meeting.id, async () => {
    throw new Error('403: insufficient_team_quota')
  })
  await tick()
  upstream.json({ finished: true })
  const failed = await ended
  assert.deepEqual([failed.state, failed.problem], ['failed', 'team_balance'])
  assert.equal(meetingLines(meeting.id).length, 1)
})

test('a to-do without an action is dropped, and a date that is not one is left open', () => {
  assert.deepEqual(readToDos([{ who: 'S2.3', what: ' 催报价 ', due: 'Friday' }, { who: 'S1.1', what: '' }, { who: 'unknown', what: 'x', due: '2026-12-25' }]), [
    { who: '2.3', what: '催报价', due: null },
    { who: '', what: 'x', due: '2026-12-25' },
  ])
})

test('a call hands requests to the agent and speaks its answer without tables', async () => {
  const { client, upstream, page, connect } = pair()
  const asked: string[] = []
  await talk(page, lan, { lang: 'zh', desk: null, keywords: [], ask: async (request) => (asked.push(request), { answer: '**有两笔**\n\n| 单 | 钱 |\n|--|--|\n| 1 | 2 |', problem: null }) }, connect)
  const session = upstream.messages('session.start')[0]!.session as { delegation: unknown; model: string }
  assert.deepEqual(session.delegation, { type: 'client' })
  upstream.json({ type: 'session.started' })
  upstream.json({ type: 'session.input_transcript.delta', delta: '还有哪些' })
  upstream.json({ type: 'session.input_transcript.delta', delta: '报销？' })
  upstream.json({ type: 'session.delegation.created', delegation: { id: 'd1' } })
  await tick()
  assert.deepEqual(asked, ['还有哪些报销？'])
  assert.deepEqual(upstream.messages('session.commentary.append'), [{ type: 'session.commentary.append', delegation_id: 'd1', content: '有两笔' }])
  assert.deepEqual(client.messages('working').map((message) => message.working), [true, false])
  client.json({ type: 'done' })
  assert.equal(upstream.messages('session.close').length, 1)
  upstream.json({ type: 'session.closed' })
  assert.equal(client.messages('done').length, 1)
})

test('speech is cut at a sentence', () => {
  const long = forSpeech(`${'一'.repeat(500)}。${'二'.repeat(600)}`)
  assert.equal(long, `${'一'.repeat(500)}。`)
})

test('a team’s admin turns features off one by one', () => {
  assert.deepEqual(setVoiceFeatures(71, { call: false, nonsense: false }), { dictation: true, meeting: true, face: true, call: false })
  assert.equal(voiceFeatures(70).call, true)
  assert.equal(setVoiceFeatures(71, { face: false }).call, false)
})

test('a socket opens only from Ebox’s own pages, and only where a route accepts it', async () => {
  // Local development has its pages on another port, so only there is the check off.
  delete process.env.EBOX_DEV_USER_ID
  const app = new Hono<{ Bindings: import('./voice.ts').SocketBindings }>()
  app.get('/open', (c) => {
    c.env.accept?.((client) => client.send('hello'))
    return c.json({})
  })
  app.get('/closed', (c) => c.json({}, 401))
  const server = createServer()
  attachSockets(server, app as unknown as InstanceType<typeof Hono>)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  const open = (path: string, origin: string) =>
    new Promise<string | number>((resolve) => {
      const socket = new WebSocket(`ws://${host}${path}`, { origin })
      socket.on('message', (data) => (resolve(data.toString()), socket.close()))
      socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0))
      socket.on('error', () => undefined)
    })
  assert.equal(await open('/open', `http://${host}`), 'hello')
  assert.equal(await open('/open', 'https://evil.example'), 403)
  assert.equal(await open('/closed', `http://${host}`), 401)
  server.close()
})

test('a recording in two languages is cut where the language changes', () => {
  assert.deepEqual(splitLanguages('Thu đủ phiếu trước ngày 28. 电梯合同要续签，报价 8.5 万。OK. 拿到以后交总监。 Đồng ý, trình giám đốc duyệt.', ['zh', 'vi']), [
    { lang: 'vi', text: 'Thu đủ phiếu trước ngày 28.' },
    { lang: 'zh', text: '电梯合同要续签，报价 8.5 万。OK. 拿到以后交总监。' },
    { lang: 'vi', text: 'Đồng ý, trình giám đốc duyệt.' },
  ])
  assert.deepEqual(splitLanguages('  ', ['zh', 'vi']), [])
})

test('outside a desk Ebox lists only the open tasks this person may see, and says which wait for them', async () => {
  const boss = { ...person(81, 'boss', 'admin'), workspace: { ...person(81, 'boss', 'admin').workspace, id: 80 } }
  const hoa = { ...person(82, 'hoa'), workspace: { ...person(82, 'hoa').workspace, id: 80 } }
  const shared = createSpace(boss, { name: 'Mua sắm', goal: '', visibility: 'workspace' })
  const closed = createSpace(boss, { name: 'Ban giám đốc', goal: '', visibility: 'members' })
  const add = (space: typeof shared, title: string, by: typeof boss) => {
    const thread = createThread(by.id, title, 'm', space.id)
    addParticipant(thread.id, by.id, by.username)
    return startTask(thread, space, { id: by.id, name: by.username })
  }
  add(shared, 'Mua giấy in', hoa)
  add(closed, 'Tăng lương quản lý', boss)
  const done = add(shared, 'Mua ghế', hoa)
  act(boss, shared, done, 'complete', done.version, '')
  const read = async (id: number) => {
    const result = await (myTasksTool(id).execute as unknown as (input: object) => Promise<{ output: { text: string }[] }>)({})
    return result.output[0]!.text
  }
  assert.match(await read(82), /could not be checked/)
  seeUser(hoa, '')
  seeUser(boss, '')
  const hers = await read(82)
  assert.match(hers, /Mua giấy in/)
  assert.doesNotMatch(hers, /Tăng lương|Ban giám đốc|Mua ghế/)
  assert.doesNotMatch(hers, /WAITS FOR THEM/)
  // Nobody moves their own request on, so only hoa's waits for the manager.
  const his = await read(81)
  assert.match(his, /Mua giấy in.*WAITS FOR THEM/)
  assert.match(his, /Tăng lương quản lý(?!.*WAITS)/)
})

test('an instant translation that adds a month is left out, so Ebox’s own takes its place', () => {
  const lines: { text: string; translated: string }[] = []
  const segments = new Segments({ line: (line) => lines.push(line), live: () => undefined })
  const say = (text: string, translated: string) =>
    segments.take([
      { text, is_final: true, speaker: '1', language: 'vi' },
      { text: translated, is_final: true, speaker: '1', language: 'zh', translation_status: 'translation' },
      { text: '<end>', is_final: true },
    ])
  say('Hạn chót là ngày 28.', '1月28日截止。')
  say('Hạn chót là ngày 28.', '28号截止。')
  assert.deepEqual(lines.map((line) => line.translated), ['', '28号截止。'])
})
