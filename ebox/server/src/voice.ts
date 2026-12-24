import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'

import type { Hono } from 'hono'
import { WebSocket, WebSocketServer } from 'ws'

import { config } from './config.ts'
import { actAsHeaders, GatewayError, gatewayFailureMessage } from './gateway.ts'
import type { TeamMember } from './gateway.ts'
import { teamGlossary } from './glossary.ts'
import { problemOf } from './problems.ts'
import type { Problem } from './problems.ts'
import { spaceRecords } from './records.ts'
import { db } from './store.ts'

/**
 * Speech in Ebox. The browser opens a WebSocket to Ebox with its session, and
 * Ebox opens one to the gateway as that person, so voice is billed like their
 * other work and the browser never holds a key. Audio passes through: nothing
 * here writes it to disk.
 */

// ---- What a team allows ----

export const VOICE_FEATURES = ['dictation', 'meeting', 'face', 'call'] as const
export type VoiceFeature = (typeof VOICE_FEATURES)[number]

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS voice_settings (
      workspace_id INTEGER PRIMARY KEY,
      off TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
  ready = true
  return database
}

/** Every feature is on until the team's admin turns it off. */
export function voiceFeatures(workspaceId: number | null | undefined): Record<VoiceFeature, boolean> {
  const row = workspaceId ? (store().prepare('SELECT off FROM voice_settings WHERE workspace_id = ?').get(workspaceId) as { off: string } | undefined) : undefined
  const off = new Set(row ? (JSON.parse(row.off) as string[]) : [])
  return Object.fromEntries(VOICE_FEATURES.map((feature) => [feature, !off.has(feature)])) as Record<VoiceFeature, boolean>
}

/** Turns the features `input` names on or off; the others keep their setting. */
export function setVoiceFeatures(workspaceId: number, input: Record<string, unknown>): Record<VoiceFeature, boolean> {
  const next = voiceFeatures(workspaceId)
  for (const feature of VOICE_FEATURES) if (typeof input[feature] === 'boolean') next[feature] = input[feature] as boolean
  const off = VOICE_FEATURES.filter((feature) => !next[feature])
  store()
    .prepare('INSERT INTO voice_settings (workspace_id, off, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET off = excluded.off, updated_at = excluded.updated_at')
    .run(workspaceId, JSON.stringify(off), Date.now())
  return next
}

// ---- The browser's socket ----

type Connect = (client: WebSocket) => void
/** A route that accepts a WebSocket calls `accept`; anything it answers instead refuses the upgrade. */
export type SocketBindings = { accept?: (connect: Connect) => void }

const MAX_FRAME_BYTES = 256 * 1024
const PING_MS = 25_000

/** A page on another site must not open a socket with this person's cookie. */
const sameOrigin = (request: IncomingMessage) => {
  if (config.devUserId) return true
  try {
    return new URL(request.headers.origin ?? '').host === request.headers.host
  } catch {
    return false
  }
}

/** Upgrades go through the same routes, session check and access gate as every other request. */
export function attachSockets(server: Server, app: Hono): void {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES })
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy())
    void (async () => {
      let connect: Connect | undefined
      let status = 403
      if (sameOrigin(request)) {
        const headers = new Headers()
        if (request.headers.cookie) headers.set('cookie', request.headers.cookie)
        const bindings: SocketBindings = { accept: (next) => (connect = next) }
        status = (await app.fetch(new Request(new URL(request.url ?? '/', 'http://ebox'), { headers }), bindings)).status
      }
      if (!connect) {
        socket.end(`HTTP/1.1 ${status === 200 ? 400 : status} Refused\r\nConnection: close\r\n\r\n`)
        return
      }
      const open = connect
      sockets.handleUpgrade(request, socket, head, (client) => {
        client.on('error', () => client.terminate())
        // A phone that lost its network never closes its socket, and the metered session behind it would stay open.
        let alive = true
        client.on('pong', () => (alive = true))
        const ping = setInterval(() => {
          if (!alive) return client.terminate()
          alive = false
          client.ping()
        }, PING_MS)
        client.on('close', () => clearInterval(ping))
        open(client)
      })
    })().catch((error: unknown) => {
      console.error('ebox voice socket failed:', error)
      socket.destroy()
    })
  })
}

export const tell = (client: WebSocket, message: unknown): void => {
  if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message))
}

/** The person's audio frames, and their JSON messages. */
export function listen(client: WebSocket, on: { audio: (pcm: Buffer) => void; message?: (message: Record<string, unknown>) => void }): void {
  client.on('message', (data: Buffer, binary: boolean) => {
    if (binary) return on.audio(data)
    try {
      const message = JSON.parse(data.toString()) as unknown
      if (message && typeof message === 'object') on.message?.(message as Record<string, unknown>)
    } catch {
      // Not a message this version knows.
    }
  })
}

// ---- The gateway's socket ----

/** Opens a gateway WebSocket as `userId`; a refusal rejects with the gateway's status and error, which `problemOf` reads. */
export function gatewaySocket(userId: number, path: string): Promise<WebSocket> {
  const dev = config.devUserId > 0
  const socket = new WebSocket(`${config.gatewayBaseUrl.replace(/^http/, 'ws')}${dev ? '/v1' : '/pg'}${path}`, {
    headers: dev ? { Authorization: `Bearer ${config.devApiKey}` } : actAsHeaders(userId),
    handshakeTimeout: 15_000,
  })
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(socket))
    socket.on('error', (error) => reject(error))
    socket.once('unexpected-response', (_request, response) => {
      let body = ''
      response.on('data', (chunk: Buffer) => (body = (body + chunk.toString()).slice(0, 4000)))
      response.on('end', () => reject(new GatewayError(`${response.statusCode}: ${body}`, response.statusCode)))
      response.on('error', reject)
    })
  })
}

/** Why a session ended, for the person: a failure without the gateway's own reason is one to try again. */
export function voiceProblem(error: unknown): Problem {
  const problem = problemOf(error)
  if (problem === 'failed') console.error('ebox voice failed:', error instanceof Error ? error.message : error)
  return problem
}

// ---- The words a team uses ----

const MAX_KEYWORDS = 100
const MAX_KEYWORD_CHARS = 50

/** Names speech recognition should know: the team's words, its people, and what the desk keeps records of. */
export function voiceKeywords(workspaceId: number | null | undefined, team: TeamMember[], spaceId?: string | null): string[] {
  const words = [
    ...team.map((member) => member.display_name || member.username),
    ...teamGlossary(workspaceId).flatMap((term) => Object.values(term.forms)),
    ...(spaceId ? spaceRecords(spaceId).map((record) => record.title) : []),
  ]
  return [...new Set(words.map((word) => word?.trim() ?? ''))].filter((word) => Array.from(word).length >= 2 && word.length <= MAX_KEYWORD_CHARS).slice(0, MAX_KEYWORDS)
}

/** The keywords a text uses, for the page to underline. */
export const heardWords = (keywords: string[], text: string): string[] => {
  const haystack = text.toLowerCase()
  return keywords.filter((word) => haystack.includes(word.toLowerCase()))
}

// ---- Dictation ----

export const DICTATION_MODEL = 'gpt-live-transcribe'
const DICTATION_RATE = 24_000
const bytesFor = (ms: number) => Math.round((DICTATION_RATE * 2 * ms) / 1000)
/** A turn ends at a pause after this long, and at the model's limit of a minute with room to spare. */
const TURN_MS = 12_000
const MAX_TURN_MS = 50_000
const PAUSE_MS = 500
const MAX_DICTATION_MS = 5 * 60_000
/** Shorter audio is refused by the model as an empty turn. */
const MIN_TURN_MS = 120

/** How loud a PCM16 frame is, 0 to 1. */
export function loudness(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / 2)
  if (samples === 0) return 0
  let sum = 0
  for (let index = 0; index < samples; index += 1) sum += (pcm.readInt16LE(index * 2) / 32768) ** 2
  return Math.sqrt(sum / samples)
}

/** Joins the parts of what was said: Chinese and Japanese run on, other scripts take a space. */
export function joinSpeech(parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((text, part) => (!text || /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]$/.test(text) || /^[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/.test(part) ? text + part : `${text} ${part}`), '')
}

type RealtimeEvent = { type?: string; item_id?: string; delta?: string; transcript?: string; error?: { code?: string; message?: string } }

/**
 * Turns one person's speech into text for their message box.
 *
 * The page sends PCM16 mono at 24 kHz and `{type:'done'}`; it receives
 * `ready`, `text` (`settled` will not change, `live` may) and `done`, or a
 * `problem`. `settled_bytes` says how much audio the settled text covers, so
 * a page whose network dropped sends the rest again to a new session.
 */
export async function dictate(client: WebSocket, userId: number, hints: { languages: string[]; keywords: string[] }, connect = gatewaySocket): Promise<void> {
  /** Audio that arrived before the model was ready. */
  let early: Buffer[] = []
  let upstream: WebSocket | undefined
  let started = false
  let finishing = false
  let over = false
  let turn = 0
  let quiet = 0
  let spoke = false
  let total = 0
  /** Turns in the order they were spoken; `item` is known once the model acknowledges the commit. */
  const turns: { bytes: number; item?: string; text?: string }[] = []
  const partial = new Map<string, string>()

  const end = (message?: unknown) => {
    if (over) return
    over = true
    if (message) tell(client, message)
    client.close()
    upstream?.close()
  }
  const settled = () => {
    const done = turns.slice(0, turns.findIndex((item) => item.text === undefined) === -1 ? turns.length : turns.findIndex((item) => item.text === undefined))
    return { text: joinSpeech(done.map((item) => item.text!)), bytes: done.reduce((sum, item) => sum + item.bytes, 0), count: done.length }
  }
  const report = () => {
    const fixed = settled()
    const known = new Set(turns.map((item) => item.item))
    const live = joinSpeech([
      ...turns.slice(fixed.count).map((item) => item.text ?? partial.get(item.item ?? '') ?? ''),
      ...[...partial].filter(([item]) => !known.has(item)).map(([, text]) => text),
    ])
    tell(client, { type: 'text', settled: fixed.text, live, settled_bytes: fixed.bytes })
    if (finishing && fixed.count === turns.length) end({ type: 'done', text: fixed.text, terms: heardWords(hints.keywords, fixed.text) })
  }
  const commit = () => {
    if (turn < bytesFor(MIN_TURN_MS)) return
    turns.push({ bytes: turn })
    turn = 0
    quiet = 0
    spoke = false
    upstream?.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
  }
  const finish = () => {
    if (finishing) return
    finishing = true
    if (!started) return
    commit()
    report()
    // The last words normally settle within a second or two; what is on screen counts when they do not.
    setTimeout(() => {
      if (over) return
      for (const item of turns) item.text ??= partial.get(item.item ?? '') ?? ''
      report()
    }, 10_000).unref()
  }
  const hear = (pcm: Buffer) => {
    if (finishing || over) return
    if (!started) {
      early.push(pcm)
      return
    }
    upstream!.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: pcm.toString('base64') }))
    turn += pcm.length
    total += pcm.length
    if (loudness(pcm) < 0.012) quiet += pcm.length
    else {
      quiet = 0
      spoke = true
    }
    if ((turn >= bytesFor(TURN_MS) && spoke && quiet >= bytesFor(PAUSE_MS)) || turn >= bytesFor(MAX_TURN_MS)) commit()
    if (total >= bytesFor(MAX_DICTATION_MS)) finish()
  }

  listen(client, { audio: hear, message: (message) => message.type === 'done' && finish() })
  client.on('close', () => end())
  try {
    upstream = await connect(userId, `/realtime?intent=transcription&model=${DICTATION_MODEL}`)
  } catch (error) {
    return end({ type: 'problem', problem: voiceProblem(error) })
  }
  if (over) return upstream.close()
  upstream.on('close', () => end({ type: 'problem', problem: 'busy' }))
  upstream.on('message', (data: Buffer) => {
    const event = JSON.parse(data.toString()) as RealtimeEvent
    switch (event.type) {
      case 'session.updated': {
        if (started) return
        started = true
        tell(client, { type: 'ready' })
        const waiting = early
        early = []
        const wanted = finishing
        finishing = false
        waiting.forEach(hear)
        if (wanted) finish()
        return
      }
      case 'input_audio_buffer.committed': {
        const next = turns.find((item) => item.item === undefined)
        if (next) next.item = event.item_id
        return
      }
      case 'conversation.item.input_audio_transcription.delta':
        partial.set(event.item_id ?? '', (partial.get(event.item_id ?? '') ?? '') + (event.delta ?? ''))
        return report()
      case 'conversation.item.input_audio_transcription.completed':
      case 'conversation.item.input_audio_transcription.failed': {
        const done = turns.find((item) => item.item === event.item_id)
        if (done) done.text = event.transcript ?? partial.get(event.item_id ?? '') ?? ''
        partial.delete(event.item_id ?? '')
        return report()
      }
      case 'error':
        return end({ type: 'problem', problem: voiceProblem(new Error(`${event.error?.code ?? ''} ${event.error?.message ?? ''}`)) })
    }
  })
  upstream.send(
    JSON.stringify({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: DICTATION_RATE },
            transcription: { model: DICTATION_MODEL, languages: hints.languages, ...(hints.keywords.length > 0 ? { keywords: hints.keywords } : {}) },
            turn_detection: null,
          },
        },
      },
    })
  )
}

// ---- Recordings ----

/** The model that reads a finished recording. */
export const transcribeModel = (): string => process.env.EBOX_TRANSCRIBE_MODEL?.trim() || 'gpt-transcribe'

/** Reads a recording through the gateway, billed to `userId`. */
export async function transcribe(userId: number, recording: Blob, name: string, hints: { languages?: string[]; keywords?: string[] } = {}, signal?: AbortSignal): Promise<{ text: string; languages: string[]; duration: number | null }> {
  const form = new FormData()
  form.set('model', transcribeModel())
  form.set('response_format', 'json')
  for (const language of hints.languages ?? []) form.append('languages[]', language)
  for (const keyword of hints.keywords ?? []) form.append('keywords[]', keyword)
  form.set('file', recording, name)
  const dev = config.devUserId > 0
  const timeout = AbortSignal.timeout(600_000)
  const response = await fetch(`${config.gatewayBaseUrl}${dev ? '/v1' : '/pg'}/audio/transcriptions`, {
    method: 'POST',
    headers: dev ? { Authorization: `Bearer ${config.devApiKey}` } : actAsHeaders(userId),
    body: form,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  const body = (await response.json().catch(() => null)) as { text?: string; languages?: { code?: string }[]; usage?: { seconds?: number } } | null
  if (!response.ok || !body) throw new GatewayError(gatewayFailureMessage(body) || `transcription failed (${response.status})`, response.status)
  return { text: (body.text ?? '').trim(), languages: (body.languages ?? []).flatMap((language) => language.code ?? []), duration: body.usage?.seconds ?? null }
}
