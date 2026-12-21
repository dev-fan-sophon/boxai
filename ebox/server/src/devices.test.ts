import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-devices-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'

const { Hono } = await import('hono')
const { createMiddleware } = await import('hono/factory')
const devices = await import('./devices.ts')
const { deviceRoutes, deviceUserRoutes } = await import('./routes-devices.ts')
const { computerTools, needsConfirmation } = await import('./tools/computer.ts')
const { addParticipant, createThread } = await import('./store.ts')
type AuthEnv = import('./auth.ts').AuthEnv

// The production order: device endpoints first, then the session-gated API.
// The fake session reads the user from a header and refuses without one, as
// the real one refuses without a cookie.
const fakeSession = createMiddleware<AuthEnv>(async (c, next) => {
  const id = Number(c.req.header('x-test-user'))
  if (!id) return c.json({ success: false, message: 'not logged in' }, 401)
  c.set('user', { id, username: `u${id}`, role: 1, group: 'default', agent_allowed: true, workspace: null })
  return next()
})
const api = new Hono<AuthEnv>()
api.use('*', fakeSession)
api.route('/', deviceUserRoutes)
const app = new Hono()
app.route('/ebox-api', deviceRoutes)
app.route('/ebox-api', api)

const asUser = (user: number, path: string, init: RequestInit = {}) =>
  app.request(`/ebox-api${path}`, { ...init, headers: { 'content-type': 'application/json', 'x-test-user': String(user), ...(init.headers ?? {}) } })
const asDevice = (token: string, path: string, init: RequestInit = {}) =>
  app.request(`/ebox-api${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Device ${token}`, ...(init.headers ?? {}) } })

async function pair(user: number, name = 'Laptop') {
  const created = (await (await asUser(user, '/devices/pairings', { method: 'POST' })).json()) as { data: { code: string } }
  const claimed = await app.request('/ebox-api/devices/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: created.data.code.toLowerCase(), name, platform: 'linux' }),
  })
  assert.equal(claimed.status, 200)
  const body = (await claimed.json()) as { data: { token: string; device: { id: string } } }
  return { token: body.data.token, id: body.data.device.id, code: created.data.code }
}

test('a pairing code is single use and expires after 10 minutes', async () => {
  const { code } = devices.createPairing(11, 1_000)
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/)
  // Expired: ten minutes and a moment later.
  assert.equal(devices.claimPairing(code, 'A', 'linux', 1_000 + devices.PAIRING_TTL_MS + 1), undefined)
  const fresh = devices.createPairing(11)
  const first = devices.claimPairing(`${fresh.code.slice(0, 4)}-${fresh.code.slice(4)}`, 'A', 'linux')
  assert.ok(first)
  assert.equal(first.token.length, 43)
  assert.equal(devices.claimPairing(fresh.code, 'B', 'linux'), undefined)
  // A new code replaces the person's unused one.
  const older = devices.createPairing(12)
  devices.createPairing(12)
  assert.equal(devices.claimPairing(older.code, 'C', 'linux'), undefined)
})

test('only the device token authorizes device endpoints, and the session API stays gated', async () => {
  const { token } = await pair(21)
  assert.equal((await asDevice('wrong', '/devices/heartbeat', { method: 'POST' })).status, 401)
  assert.equal((await app.request('/ebox-api/devices/next?wait=0')).status, 401)
  assert.equal((await asDevice(token, '/devices/heartbeat', { method: 'POST' })).status, 200)
  // A device token is not a session: the person's own endpoints refuse it.
  assert.equal((await asDevice(token, '/devices')).status, 401)
  const listed = (await (await asUser(21, '/devices')).json()) as { data: { id: string; online: boolean; name: string }[] }
  assert.deepEqual(listed.data.map((device) => [device.name, device.online]), [['Laptop', true]])
  // Revoked: the token stops working at once.
  const id = listed.data[0]!.id
  assert.equal((await asUser(21, `/devices/${id}`, { method: 'DELETE' })).status, 200)
  assert.equal((await asDevice(token, '/devices/heartbeat', { method: 'POST' })).status, 401)
})

test('a waiting long poll receives a command, and the result reaches the waiting tool call', async () => {
  const { token } = await pair(31)
  const thread = createThread(31, 'Insurance', 'test-model')
  const [, computer] = computerTools(thread)
  const poll = asDevice(token, '/devices/next?wait=5000')
  // The poll is waiting when the agent calls the tool.
  await new Promise((resolve) => setTimeout(resolve, 50))
  const called = computer!.execute({ action: 'open_url', url: 'https://baohiemxahoi.gov.vn/', step: 'Mở cổng BHXH' } as never, undefined as never, {} as never)
  const command = ((await (await poll).json()) as { data: { id: string; action: string; thread_id: string; args: { url: string }; confirm: boolean } }).data
  assert.equal(command.action, 'open_url')
  assert.equal(command.thread_id, thread.id)
  assert.equal(command.args.url, 'https://baohiemxahoi.gov.vn/')
  assert.equal(command.confirm, false)
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
  const answered = await asDevice(token, `/devices/results/${command.id}`, {
    method: 'POST',
    body: JSON.stringify({ ok: true, url: 'https://baohiemxahoi.gov.vn/', title: 'BHXH', screenshot_png_base64: png }),
  })
  assert.equal(answered.status, 200)
  const result = (await called) as { output: { type: string; text?: string; data?: string }[]; isError: boolean }
  assert.equal(result.isError, false)
  assert.match(result.output[0]!.text!, /open_url done on Laptop[\s\S]*Title: BHXH/)
  assert.deepEqual(result.output[1], { type: 'image', data: png, mimeType: 'image/png' })
  // The trail: the step, its result, and its screenshot for the owner only.
  const trail = (await (await asUser(31, `/devices/actions?thread=${thread.id}`)).json()) as { data: { id: string; status: string; screenshot: boolean; args: { step: string } }[] }
  assert.deepEqual(trail.data.map((step) => [step.status, step.screenshot, step.args.step]), [['done', true, 'Mở cổng BHXH']])
  assert.equal((await asUser(31, `/devices/actions/${trail.data[0]!.id}/screenshot`)).status, 200)
  assert.equal((await asUser(32, `/devices/actions/${trail.data[0]!.id}/screenshot`)).status, 404)
  assert.equal((await asUser(32, `/devices/actions?thread=${thread.id}`)).status, 404)
  // Answered once: a second answer is refused.
  assert.equal((await asDevice(token, `/devices/results/${command.id}`, { method: 'POST', body: JSON.stringify({ ok: true }) })).status, 404)
})

test('a computer works only for the person who paired it', async () => {
  const mine = await pair(41, 'Mine')
  const theirs = await pair(42, 'Theirs')
  const thread = createThread(41, 'Tax', 'test-model')
  // Another person's device is not offered, by name or otherwise.
  assert.match(devices.pickDevice(41, 'Theirs').problem ?? '', /No paired computer/)
  const device = devices.pickDevice(41).device!
  assert.equal(device.name, 'Mine')
  const sent = devices.sendCommand({ userId: 41, threadId: thread.id, device, action: 'screenshot', args: {}, confirm: false })
  // The other device's poll gets nothing, and cannot answer for this command.
  const other = (await (await asDevice(theirs.token, '/devices/next?wait=0')).json()) as { data: unknown }
  assert.equal(other.data, null)
  const command = ((await (await asDevice(mine.token, '/devices/next?wait=0')).json()) as { data: { id: string } }).data
  assert.equal((await asDevice(theirs.token, `/devices/results/${command.id}`, { method: 'POST', body: JSON.stringify({ ok: true }) })).status, 404)
  assert.equal((await asDevice(mine.token, `/devices/results/${command.id}`, { method: 'POST', body: JSON.stringify({ ok: true, text: 'ok' }) })).status, 200)
  assert.equal((await sent).text, 'ok')
  // Revoking needs the owner.
  assert.equal((await asUser(42, `/devices/${mine.id}`, { method: 'DELETE' })).status, 404)
  // A device given to another user's thread is refused outright.
  const refused = await devices.sendCommand({ userId: 42, threadId: thread.id, device, action: 'screenshot', args: {}, confirm: false })
  assert.equal(refused.ok, false)
  // Once someone else joins the conversation, the tool stops acting.
  addParticipant(thread.id, 43, 'u43')
  const [, computer] = computerTools(thread)
  const result = (await computer!.execute({ action: 'screenshot' } as never, undefined as never, {} as never)) as { isError: boolean; output: { text: string }[] }
  assert.equal(result.isError, true)
  assert.match(result.output[0]!.text, /alone/)
})

test('an unanswered confirmation counts as denied, and typed secrets are masked', async () => {
  const { token } = await pair(51)
  const thread = createThread(51, 'Payroll', 'test-model')
  const saved = { ...devices.timeouts }
  devices.timeouts.result = 100
  try {
    const device = devices.pickDevice(51).device!
    const sent = devices.sendCommand({ userId: 51, threadId: thread.id, device, action: 'type', args: { text: 'hunter2', selector: '#password' }, confirm: true })
    const command = ((await (await asDevice(token, '/devices/next?wait=0')).json()) as { data: { confirm: boolean; args: { text: string } } }).data
    assert.equal(command.confirm, true)
    // The computer gets the real text; only the record is masked.
    assert.equal(command.args.text, 'hunter2')
    const result = await sent
    assert.equal(result.ok, false)
    assert.equal(result.denied, true)
    // The computer is told to drop the prompt it shows.
    const cancel = ((await (await asDevice(token, '/devices/next?wait=0')).json()) as { data: { action: string; args: { command_id: string } } }).data
    assert.deepEqual([cancel.action, cancel.args.command_id], ['cancel', result.action_id])
    const [step] = devices.threadActions(thread.id)
    assert.deepEqual([step!.status, step!.args.text], ['denied', devices.MASK])
  } finally {
    Object.assign(devices.timeouts, saved)
  }
  assert.equal(needsConfirmation('click', { text: 'Nộp hồ sơ' }), true)
  assert.equal(devices.maskArgs('type', { text: 'a', secret: true }).text, devices.MASK)
  assert.equal(devices.maskArgs('type', { text: 'Nguyễn Văn A', selector: '#name' }).text, 'Nguyễn Văn A')
})

test('Stop ends the running step at once and holds until the person writes again', async () => {
  const { token } = await pair(61)
  const thread = createThread(61, 'Job posts', 'test-model')
  const device = devices.pickDevice(61).device!
  const first = devices.sendCommand({ userId: 61, threadId: thread.id, device, action: 'click', args: { x: 1, y: 2 }, confirm: false })
  const queued = devices.sendCommand({ userId: 61, threadId: thread.id, device, action: 'read_page', args: {}, confirm: false })
  await asDevice(token, '/devices/next?wait=0')
  // Another person cannot stop this thread.
  assert.equal((await asUser(62, '/devices/stop', { method: 'POST', body: JSON.stringify({ thread_id: thread.id }) })).status, 404)
  const stopped = (await (await asUser(61, '/devices/stop', { method: 'POST', body: JSON.stringify({ thread_id: thread.id }) })).json()) as { data: { stopped: number } }
  assert.equal(stopped.data.stopped, 2)
  assert.equal((await first).stopped, true)
  assert.equal((await queued).stopped, true)
  // The computer hears about it on its next poll, and the queued step never reaches it.
  const heard: string[] = []
  for (;;) {
    const next = ((await (await asDevice(token, '/devices/next?wait=0')).json()) as { data: { action: string } | null }).data
    if (!next) break
    heard.push(next.action)
  }
  assert.deepEqual(heard.sort(), ['cancel', 'stop'])
  const refused = await devices.sendCommand({ userId: 61, threadId: thread.id, device, action: 'screenshot', args: {}, confirm: false })
  assert.equal(refused.stopped, true)
  devices.clearComputerStop(thread.id)
  const again = devices.sendCommand({ userId: 61, threadId: thread.id, device, action: 'screenshot', args: {}, confirm: false })
  // Stop pressed on the computer ends it too.
  assert.equal((await asDevice(token, '/devices/self/stop', { method: 'POST', body: JSON.stringify({ thread_id: thread.id }) })).status, 200)
  assert.equal((await again).stopped, true)
})
