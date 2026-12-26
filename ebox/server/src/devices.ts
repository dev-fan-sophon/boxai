import { createHash, randomBytes, randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from './config.ts'
import { db } from './store.ts'

/**
 * Computers paired through BoxAI Connect, and the command channel an agent
 * uses to operate one. A pairing code made in Ebox is the only credential a
 * computer shows to get its device token; the server keeps the token's
 * SHA-256 only. Commands wait in memory for the computer's long poll, and the
 * tool call that sent one waits for its result: a restart interrupts the
 * tool call anyway, so nothing about a pending command needs to survive one.
 * Every command is recorded, with typed secrets masked, so the person can
 * review what their computer was made to do.
 */

export const PAIRING_TTL_MS = 10 * 60_000
export const ONLINE_MS = 60_000
export const POLL_MS = 25_000
/** How long a queued command may wait for the computer to take it. */
export const PICKUP_MS = 30_000
/** How long a taken command may run, a person's confirmation included. */
export const RESULT_MS = 3 * 60_000
/** A Stop holds until the person writes again, or at most this long. */
export const STOP_HOLD_MS = 15 * 60_000

// No 0/O or 1/I: the code is read off one screen and typed into another.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024
const MAX_TEXT = 60_000

export type Device = {
  id: string
  user_id: number
  name: string
  platform: string
  created_at: number
  last_seen: number | null
}
export type DeviceView = Omit<Device, 'user_id'> & { online: boolean }

export type ComputerCommand = {
  id: string
  thread_id: string
  action: string
  args: Record<string, unknown>
  /** Ask the person before running it. The computer may ask on its own as well. */
  confirm: boolean
}

export type ComputerResult = {
  ok: boolean
  text?: string
  screenshot_png_base64?: string
  url?: string
  title?: string
  error?: string
  /** The person said no, or did not answer in time. */
  denied?: boolean
  /** The person stopped the task. */
  stopped?: boolean
  /** The computer saw that the typed field was a password field. */
  secret_field?: boolean
  /** Why a system in the company's network could not be read; `unsent` when the computer never took the command. */
  code?: string
  /** Such a system's answer. */
  status?: number
  cookies?: string[]
  body_base64?: string
}

export type ActionStatus = 'queued' | 'sent' | 'done' | 'error' | 'denied' | 'stopped'
export type ActionRecord = {
  id: string
  thread_id: string
  device_id: string
  device_name: string
  action: string
  args: Record<string, unknown>
  status: ActionStatus
  text: string | null
  url: string | null
  title: string | null
  error: string | null
  screenshot: boolean
  created_at: number
  finished_at: number | null
}

let ready = false

function tables() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS device_pairings (
      code TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS device_pairings_user ON device_pairings (user_id);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_seen INTEGER,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS devices_user ON devices (user_id, revoked_at);
    CREATE TABLE IF NOT EXISTS computer_actions (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      device_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      action TEXT NOT NULL,
      args TEXT NOT NULL,
      status TEXT NOT NULL,
      text TEXT,
      url TEXT,
      title TEXT,
      error TEXT,
      screenshot INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS computer_actions_thread ON computer_actions (thread_id, created_at);
  `)
  ready = true
  return database
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
const DEVICE_COLUMNS = 'id, user_id, name, platform, created_at, last_seen'

export const isOnline = (device: Pick<Device, 'last_seen'>, now = Date.now()) =>
  device.last_seen !== null && now - device.last_seen < ONLINE_MS

const view = ({ user_id: _user, ...device }: Device): DeviceView => ({ ...device, online: isOnline(device) })

/** A code for `userId` to type into Connect: 8 characters, single use, 10 minutes. */
export function createPairing(userId: number, now = Date.now()): { code: string; expires_at: number } {
  const database = tables()
  database.prepare('DELETE FROM device_pairings WHERE expires_at < ?').run(now - PAIRING_TTL_MS)
  // A new code replaces the person's unused ones, so only one is ever live.
  database.prepare('DELETE FROM device_pairings WHERE user_id = ? AND used_at IS NULL').run(userId)
  let code = ''
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  const expires = now + PAIRING_TTL_MS
  database.prepare('INSERT INTO device_pairings (code, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(code, userId, now, expires)
  return { code, expires_at: expires }
}

/** Codes are shown in groups and may be typed in lower case. */
export const normalizeCode = (code: unknown) => (typeof code === 'string' ? code.toUpperCase().replace(/[\s-]/g, '') : '')

/**
 * Trade a live pairing code for a new device and its token. The code is
 * marked used in the same statement that checks it, so two computers racing
 * with one code cannot both win.
 */
export function claimPairing(
  rawCode: unknown,
  name: string,
  platform: string,
  now = Date.now()
): { token: string; device: DeviceView } | undefined {
  const code = normalizeCode(rawCode)
  if (code.length !== 8) return undefined
  const database = tables()
  const pairing = database.prepare('SELECT user_id FROM device_pairings WHERE code = ?').get(code) as { user_id: number } | undefined
  if (!pairing) return undefined
  const used = database
    .prepare('UPDATE device_pairings SET used_at = ? WHERE code = ? AND used_at IS NULL AND expires_at > ?')
    .run(now, code, now)
  if (used.changes !== 1) return undefined
  const token = randomBytes(32).toString('base64url')
  const device: Device = {
    id: crypto.randomUUID(),
    user_id: pairing.user_id,
    name: name.trim().slice(0, 80) || 'Computer',
    platform: platform.trim().slice(0, 40) || 'unknown',
    created_at: now,
    last_seen: now,
  }
  database
    .prepare('INSERT INTO devices (id, user_id, name, platform, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(device.id, device.user_id, device.name, device.platform, hashToken(token), now, now)
  return { token, device: view(device) }
}

/** The live device a token belongs to. */
export function deviceByToken(token: string): Device | undefined {
  if (!token || token.length > 200) return undefined
  return tables()
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE token_hash = ? AND revoked_at IS NULL`)
    .get(hashToken(token)) as Device | undefined
}

export function touchDevice(deviceId: string, now = Date.now()) {
  tables().prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now, deviceId)
}

export function deviceById(id: string): Device | undefined {
  return tables().prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = ? AND revoked_at IS NULL`).get(id) as Device | undefined
}

function userDevices(userId: number): Device[] {
  return tables()
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at`)
    .all(userId) as Device[]
}

export const listDevices = (userId: number): DeviceView[] => userDevices(userId).map(view)

export function renameDevice(userId: number, id: string, name: string): DeviceView | undefined {
  const trimmed = name.trim().slice(0, 80)
  if (!trimmed) return undefined
  const changed = tables().prepare('UPDATE devices SET name = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL').run(trimmed, id, userId)
  if (changed.changes !== 1) return undefined
  return listDevices(userId).find((device) => device.id === id)
}

/** Revoke a device: its token stops working and its pending commands end. */
export function revokeDevice(userId: number, id: string): boolean {
  const changed = tables().prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL').run(Date.now(), id, userId)
  if (changed.changes !== 1) return false
  for (const [actionId, pending] of waiting) {
    if (pending.device_id === id) finish(actionId, { ok: false, error: 'The computer was unpaired.' }, 'error')
  }
  pollers.get(id)?.(null)
  controls.delete(id)
  return true
}

/** Which of the person's devices a command goes to: by id or name, or the one online. */
export function pickDevice(userId: number, wanted?: string): { device?: Device; problem?: string } {
  const devices = userDevices(userId)
  if (devices.length === 0) return { problem: 'No computer is paired. Ask the person to open Settings › Computers in Ebox and pair BoxAI Connect.' }
  if (wanted) {
    const needle = wanted.trim().toLowerCase()
    const device = devices.find((one) => one.id === wanted) ?? devices.find((one) => one.name.toLowerCase() === needle)
    if (!device) return { problem: `No paired computer named ${JSON.stringify(wanted)}. Use computer_status to see them.` }
    if (!isOnline(device)) return { problem: `${device.name} is offline. Ask the person to open BoxAI Connect on it.` }
    return { device }
  }
  const online = devices.filter((one) => isOnline(one))
  if (online.length === 0) return { problem: 'None of the paired computers is online. Ask the person to open BoxAI Connect.' }
  if (online.length > 1) return { problem: `Several computers are online (${online.map((one) => one.name).join(', ')}); pass device.` }
  return { device: online[0] }
}

// ---- Masking ----

const SECRET_HINT = /pass|pwd|otp|pin\b|cvv|cvc|secret|token|mật khẩu|mat-khau|matkhau/i
export const MASK = '••••••'

/** The arguments as recorded: text typed as a secret, or into a field that looks like one, is masked. */
export function maskArgs(action: string, args: Record<string, unknown>): Record<string, unknown> {
  const masked = { ...args }
  if (!['type', 'desktop_type'].includes(action) || typeof masked.text !== 'string') return masked
  const selector = typeof masked.selector === 'string' ? masked.selector : ''
  if (masked.secret === true || SECRET_HINT.test(selector)) masked.text = MASK
  return masked
}

// ---- Commands ----

type Pending = {
  command: ComputerCommand
  user_id: number
  device_id: string
  sent: boolean
  /** An agent's step is kept for its person to review; a reading of a company system is not. */
  recorded: boolean
  resolve: (result: ComputerResult) => void
  timer: ReturnType<typeof setTimeout>
}

const waiting = new Map<string, Pending>()
const queues = new Map<string, string[]>()
const controls = new Map<string, ComputerCommand[]>()
const pollers = new Map<string, (command: ComputerCommand | null) => void>()
const stops = new Map<string, number>()

function screenshotPath(actionId: string) {
  return join(config.dataDir, 'computer', `${actionId}.png`)
}

function finish(actionId: string, result: ComputerResult, status: ActionStatus) {
  const pending = waiting.get(actionId)
  if (!pending) return
  waiting.delete(actionId)
  clearTimeout(pending.timer)
  const queue = queues.get(pending.device_id)
  if (queue) queues.set(pending.device_id, queue.filter((id) => id !== actionId))
  // A command the computer already holds is told to drop, so a prompt it shows goes away.
  if (pending.sent && status !== 'done' && status !== 'error') {
    pushControl(pending.device_id, { id: crypto.randomUUID(), thread_id: pending.command.thread_id, action: 'cancel', args: { command_id: actionId }, confirm: false })
  }
  if (!pending.recorded) return pending.resolve(result)
  let screenshot = 0
  const png = result.screenshot_png_base64 ? Buffer.from(result.screenshot_png_base64, 'base64') : undefined
  if (png && png.length > 0 && png.length <= MAX_SCREENSHOT_BYTES) {
    mkdirSync(join(config.dataDir, 'computer'), { recursive: true })
    writeFileSync(screenshotPath(actionId), png)
    screenshot = 1
  }
  const database = tables()
  if (result.secret_field && ['type', 'desktop_type'].includes(pending.command.action)) {
    const row = database.prepare('SELECT args FROM computer_actions WHERE id = ?').get(actionId) as { args: string } | undefined
    const args = row ? { ...(JSON.parse(row.args) as Record<string, unknown>), text: MASK } : undefined
    if (args) database.prepare('UPDATE computer_actions SET args = ? WHERE id = ?').run(JSON.stringify(args), actionId)
  }
  database
    .prepare('UPDATE computer_actions SET status = ?, text = ?, url = ?, title = ?, error = ?, screenshot = ?, finished_at = ? WHERE id = ?')
    .run(
      status,
      typeof result.text === 'string' ? result.text.slice(0, MAX_TEXT) : null,
      typeof result.url === 'string' ? result.url.slice(0, 2000) : null,
      typeof result.title === 'string' ? result.title.slice(0, 500) : null,
      typeof result.error === 'string' ? result.error.slice(0, 2000) : null,
      screenshot,
      Date.now(),
      actionId
    )
  pending.resolve(png && screenshot ? result : { ...result, screenshot_png_base64: undefined })
}

function pushControl(deviceId: string, command: ComputerCommand) {
  const poller = pollers.get(deviceId)
  if (poller) {
    poller(command)
    return
  }
  controls.set(deviceId, [...(controls.get(deviceId) ?? []), command].slice(-20))
}

function takeNext(deviceId: string): ComputerCommand | null {
  const control = controls.get(deviceId)?.shift()
  if (control) return control
  const queue = queues.get(deviceId) ?? []
  const id = queue.shift()
  if (!id) return null
  const pending = waiting.get(id)
  if (!pending) return takeNext(deviceId)
  pending.sent = true
  tables().prepare("UPDATE computer_actions SET status = 'sent' WHERE id = ?").run(id)
  clearTimeout(pending.timer)
  pending.timer = setTimeout(
    () => finish(id, pending.command.confirm ? { ok: false, denied: true, error: 'The person did not answer in time; the step was not run.' } : { ok: false, error: 'The computer did not finish the step in time.' }, pending.command.confirm ? 'denied' : 'error'),
    timeouts.result
  )
  return pending.command
}

/** Timeouts, shortened by tests. */
export const timeouts = { pickup: PICKUP_MS, result: RESULT_MS }

/**
 * The device's long poll: the next command, or null after `waitMs`. A newer
 * poll from the same device ends the older one.
 */
export function nextCommand(deviceId: string, waitMs = POLL_MS, signal?: AbortSignal): Promise<ComputerCommand | null> {
  touchDevice(deviceId)
  pollers.get(deviceId)?.(null)
  const ready = takeNext(deviceId)
  if (ready || waitMs <= 0) return Promise.resolve(ready)
  return new Promise((resolve) => {
    const done = (command: ComputerCommand | null) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', aborted)
      if (pollers.get(deviceId) === wake) pollers.delete(deviceId)
      resolve(command)
    }
    // Woken by a new command: take it now, so it is marked sent with the poll that carries it.
    const wake = (command: ComputerCommand | null) => done(command)
    const aborted = () => done(null)
    const timer = setTimeout(() => done(null), waitMs)
    signal?.addEventListener('abort', aborted, { once: true })
    pollers.set(deviceId, wake)
  })
}

/** A device's answer to a command it was given. Only the device it went to may answer. */
export function deliverResult(deviceId: string, actionId: string, result: ComputerResult): boolean {
  const pending = waiting.get(actionId)
  if (!pending || pending.device_id !== deviceId || !pending.sent) return false
  touchDevice(deviceId)
  const status: ActionStatus = result.ok ? 'done' : result.stopped ? 'stopped' : result.denied ? 'denied' : 'error'
  finish(actionId, result, status)
  return true
}

export function stoppedAt(threadId: string, now = Date.now()): number | undefined {
  const at = stops.get(threadId)
  if (at === undefined) return undefined
  if (now - at > STOP_HOLD_MS) {
    stops.delete(threadId)
    return undefined
  }
  return at
}

/** The person wrote again: the agent may use the computer again. */
export function clearComputerStop(threadId: string) {
  stops.delete(threadId)
}

/**
 * Stop computer use for a thread of `userId` (or all of their threads): queued
 * and running commands end at once, the computers drop what they hold, and
 * new commands from the thread are refused until the person writes again.
 */
export function stopComputer(userId: number, threadId?: string): number {
  let stopped = 0
  const threads = new Set<string>(threadId ? [threadId] : [])
  for (const [actionId, pending] of [...waiting]) {
    if (!pending.recorded || pending.user_id !== userId || (threadId && pending.command.thread_id !== threadId)) continue
    threads.add(pending.command.thread_id)
    finish(actionId, { ok: false, stopped: true, error: 'The person stopped computer use for this task.' }, 'stopped')
    stopped += 1
  }
  for (const thread of threads) stops.set(thread, Date.now())
  for (const device of userDevices(userId)) {
    for (const thread of threads) pushControl(device.id, { id: crypto.randomUUID(), thread_id: thread, action: 'stop', args: {}, confirm: false })
  }
  return stopped
}

/** Stop pressed on the computer: the tasks it is working for, and the one it names. */
export function stopFromDevice(device: Device, threadId?: string): number {
  const threads = new Set<string>()
  if (threadId) threads.add(threadId)
  for (const pending of waiting.values()) if (pending.recorded && pending.device_id === device.id) threads.add(pending.command.thread_id)
  let stopped = 0
  for (const thread of threads) {
    const owner = tables().prepare('SELECT user_id FROM threads WHERE id = ?').get(thread) as { user_id: number } | undefined
    if (owner?.user_id === device.user_id) stopped += stopComputer(device.user_id, thread)
  }
  return stopped
}

/**
 * Send a command to one of `userId`'s devices for their thread and wait for
 * the result. Never throws for the computer's own failures; they come back
 * as a result with ok false.
 */
export function sendCommand(input: {
  userId: number
  threadId: string
  device: Device
  action: string
  args: Record<string, unknown>
  confirm: boolean
  signal?: AbortSignal
}): Promise<ComputerResult & { action_id: string }> {
  const { userId, threadId, device, action, args, confirm, signal } = input
  if (device.user_id !== userId) return Promise.resolve({ action_id: '', ok: false, error: 'That computer belongs to someone else.' })
  if (stoppedAt(threadId) !== undefined) {
    return Promise.resolve({ action_id: '', ok: false, stopped: true, error: 'The person stopped computer use for this task. Do not continue it; wait for their next message.' })
  }
  const id = crypto.randomUUID()
  const command: ComputerCommand = { id, thread_id: threadId, action, args, confirm }
  tables()
    .prepare(
      `INSERT INTO computer_actions (id, thread_id, user_id, device_id, device_name, action, args, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
    )
    .run(id, threadId, userId, device.id, device.name, action, JSON.stringify(maskArgs(action, args)), Date.now())
  return enqueue(device, command, true, signal).then((result) => ({ ...result, action_id: id }))
}

/**
 * Has a computer allow or read a system in the company's network, outside any
 * agent's task. What is asked may hold a password, so none of it is recorded.
 */
export function askComputer(device: Device, action: string, args: Record<string, unknown>, options: { confirm?: boolean; signal?: AbortSignal } = {}): Promise<ComputerResult> {
  return enqueue(device, { id: crypto.randomUUID(), thread_id: 'system', action, args, confirm: options.confirm === true }, false, options.signal)
}

/** Puts a command in the computer's queue and waits for its result. */
function enqueue(device: Device, command: ComputerCommand, recorded: boolean, signal?: AbortSignal): Promise<ComputerResult> {
  const { id } = command
  return new Promise((resolve) => {
    const aborted = () => finish(id, { ok: false, stopped: true, error: 'The task was stopped.' }, 'stopped')
    const pending: Pending = {
      command,
      user_id: device.user_id,
      device_id: device.id,
      sent: false,
      recorded,
      resolve: (result) => {
        signal?.removeEventListener('abort', aborted)
        resolve(result)
      },
      timer: setTimeout(() => finish(id, { ok: false, code: 'unsent', error: `${device.name} did not pick up the step; is BoxAI Connect running?` }, 'error'), timeouts.pickup),
    }
    waiting.set(id, pending)
    queues.set(device.id, [...(queues.get(device.id) ?? []), id])
    if (signal?.aborted) return aborted()
    signal?.addEventListener('abort', aborted, { once: true })
    const poller = pollers.get(device.id)
    if (poller) poller(takeNext(device.id))
  })
}

/** The recorded steps of a thread, oldest first. */
export function threadActions(threadId: string, limit = 500): ActionRecord[] {
  const rows = tables()
    .prepare(
      `SELECT id, thread_id, device_id, device_name, action, args, status, text, url, title, error, screenshot, created_at, finished_at
       FROM computer_actions WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?`
    )
    .all(threadId, limit) as (Omit<ActionRecord, 'args' | 'screenshot'> & { args: string; screenshot: number })[]
  return rows.reverse().map((row) => ({ ...row, args: JSON.parse(row.args) as Record<string, unknown>, screenshot: row.screenshot === 1 }))
}

/** A recorded screenshot, only for the person whose computer took it. */
export function actionScreenshot(userId: number, actionId: string): Buffer | undefined {
  const row = tables().prepare('SELECT user_id, screenshot FROM computer_actions WHERE id = ?').get(actionId) as { user_id: number; screenshot: number } | undefined
  if (!row || row.user_id !== userId || row.screenshot !== 1) return undefined
  try {
    return readFileSync(screenshotPath(actionId))
  } catch {
    return undefined
  }
}
