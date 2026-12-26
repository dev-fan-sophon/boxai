import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'

import type { AuthEnv } from './auth.ts'
import {
  actionScreenshot,
  claimPairing,
  createPairing,
  deliverResult,
  deviceByToken,
  listDevices,
  nextCommand,
  POLL_MS,
  renameDevice,
  revokeDevice,
  stopComputer,
  stopFromDevice,
  threadActions,
  touchDevice,
} from './devices.ts'
import type { ComputerResult, Device } from './devices.ts'
import { findThread } from './store.ts'

type DeviceEnv = { Variables: { device: Device } }

const MAX_RESULT_BYTES = 12 * 1024 * 1024

/** `Authorization: Device <token>`: the token Connect got when it was paired. */
const deviceAuth = createMiddleware<DeviceEnv>(async (c, next) => {
  const header = c.req.header('authorization') ?? ''
  const device = header.startsWith('Device ') ? deviceByToken(header.slice('Device '.length).trim()) : undefined
  if (!device) return c.json({ success: false, message: 'device not paired' }, 401)
  c.set('device', device)
  return next()
})

/**
 * Endpoints BoxAI Connect calls. They never see the session cookie: mount
 * them on the root app before the session-authenticated API.
 */
export const deviceRoutes = new Hono<DeviceEnv>()

deviceRoutes.post('/devices/claim', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { code?: unknown; name?: unknown; platform?: unknown } | null
  const claimed = claimPairing(body?.code, typeof body?.name === 'string' ? body.name : '', typeof body?.platform === 'string' ? body.platform : '')
  if (!claimed) return c.json({ success: false, message: 'the code is wrong, used, or expired' }, 400)
  return c.json({ success: true, data: { token: claimed.token, device: { id: claimed.device.id, name: claimed.device.name } } })
})

deviceRoutes.get('/devices/next', deviceAuth, async (c) => {
  const asked = Number(c.req.query('wait'))
  const wait = Number.isFinite(asked) && asked >= 0 ? Math.min(asked, POLL_MS) : POLL_MS
  const command = await nextCommand(c.get('device').id, wait, c.req.raw.signal)
  return c.json({ success: true, data: command })
})

deviceRoutes.post('/devices/results/:id', deviceAuth, async (c) => {
  const length = Number(c.req.header('content-length') ?? 0)
  if (length > MAX_RESULT_BYTES) return c.json({ success: false, message: 'result too large' }, 413)
  const body = (await c.req.json().catch(() => null)) as ComputerResult | null
  if (!body || typeof body !== 'object' || typeof body.ok !== 'boolean') return c.json({ success: false, message: 'invalid result' }, 400)
  const result: ComputerResult = {
    ok: body.ok,
    text: typeof body.text === 'string' ? body.text : undefined,
    screenshot_png_base64: typeof body.screenshot_png_base64 === 'string' ? body.screenshot_png_base64 : undefined,
    url: typeof body.url === 'string' ? body.url : undefined,
    title: typeof body.title === 'string' ? body.title : undefined,
    error: typeof body.error === 'string' ? body.error : undefined,
    denied: body.denied === true,
    stopped: body.stopped === true,
    secret_field: body.secret_field === true,
    code: typeof body.code === 'string' && body.code !== 'unsent' ? body.code : undefined,
    status: Number.isInteger(body.status) && body.status! >= 200 && body.status! <= 599 ? body.status : undefined,
    cookies: Array.isArray(body.cookies) ? body.cookies.filter((item) => typeof item === 'string') : undefined,
    body_base64: typeof body.body_base64 === 'string' ? body.body_base64 : undefined,
  }
  if (!deliverResult(c.get('device').id, c.req.param('id'), result)) return c.json({ success: false, message: 'no such command' }, 404)
  return c.json({ success: true })
})

deviceRoutes.post('/devices/heartbeat', deviceAuth, (c) => {
  const device = c.get('device')
  touchDevice(device.id)
  return c.json({ success: true, data: { id: device.id, name: device.name } })
})

deviceRoutes.post('/devices/self/stop', deviceAuth, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { thread_id?: unknown }
  const stopped = stopFromDevice(c.get('device'), typeof body.thread_id === 'string' ? body.thread_id : undefined)
  return c.json({ success: true, data: { stopped } })
})

/** Connect unpairs itself, for example when the person signs out of BoxAI. */
deviceRoutes.delete('/devices/self', deviceAuth, (c) => {
  const device = c.get('device')
  revokeDevice(device.user_id, device.id)
  return c.json({ success: true })
})

/** What the person does in Ebox. Mount inside the session-authenticated API. */
export const deviceUserRoutes = new Hono<AuthEnv>()

deviceUserRoutes.get('/devices', (c) => c.json({ success: true, data: listDevices(c.get('user').id) }))

deviceUserRoutes.post('/devices/pairings', (c) => c.json({ success: true, data: createPairing(c.get('user').id) }))

deviceUserRoutes.patch('/devices/:id', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null
  const device = typeof body?.name === 'string' ? renameDevice(c.get('user').id, c.req.param('id'), body.name) : undefined
  if (!device) return c.json({ success: false, message: 'device not found' }, 404)
  return c.json({ success: true, data: device })
})

deviceUserRoutes.delete('/devices/:id', (c) => {
  if (!revokeDevice(c.get('user').id, c.req.param('id'))) return c.json({ success: false, message: 'device not found' }, 404)
  return c.json({ success: true })
})

/** Stop computer use for one thread, or for every thread when none is named. */
deviceUserRoutes.post('/devices/stop', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { thread_id?: unknown }
  const threadId = typeof body.thread_id === 'string' ? body.thread_id : undefined
  const userId = c.get('user').id
  if (threadId && findThread(threadId)?.user_id !== userId) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: { stopped: stopComputer(userId, threadId) } })
})

/** The recorded computer steps of a thread; only its owner's computer acts in it. */
deviceUserRoutes.get('/devices/actions', (c) => {
  const thread = findThread(c.req.query('thread') ?? '')
  if (!thread || thread.user_id !== c.get('user').id) return c.json({ success: false, message: 'thread not found' }, 404)
  return c.json({ success: true, data: threadActions(thread.id) })
})

deviceUserRoutes.get('/devices/actions/:id/screenshot', (c) => {
  const png = actionScreenshot(c.get('user').id, c.req.param('id'))
  if (!png) return c.json({ success: false, message: 'not found' }, 404)
  return c.body(new Uint8Array(png), 200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' })
})
