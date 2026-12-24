import type { WebSocket } from 'ws'

import { teamGlossary } from './glossary.ts'
import { isLanguage, LANGUAGES } from './prefs.ts'
import type { Language } from './prefs.ts'
import type { Problem } from './problems.ts'
import { addsMonth, translateTexts } from './translate.ts'
import { gatewaySocket, listen, tell, voiceProblem } from './voice.ts'

/**
 * Live interpretation between two languages, for meetings and for two people
 * sharing one phone. The model hears both languages, says who speaks, and
 * translates as they go; Ebox then corrects each finished sentence with its
 * own translation, which knows the team's words.
 */

export const INTERPRET_MODEL = 'soniox-stt-rt-v5'
export const INTERPRET_RATE = 16_000
const VOICE = 'Daniel'
/** Someone who talks without a pause still gets finished lines, at a sentence end past this length. */
const LONG_LINE = 160

export type Token = { text: string; is_final?: boolean; speaker?: string | number; language?: string; translation_status?: string }
/** What one person said without a break. */
export type Segment = { speaker: string; lang: string; text: string; translated: string; at: number }

/**
 * Builds lines from the model's tokens. Final tokens come once and add up;
 * the others are the current guess and replace the last one. A translation
 * follows the words it translates, and `<end>` follows both.
 */
export class Segments {
  private open: Segment[] = []
  private readonly on: { line: (segment: Segment) => void; live: (segments: Segment[]) => void }

  constructor(on: { line: (segment: Segment) => void; live: (segments: Segment[]) => void }) {
    this.on = on
  }

  private add(to: Segment[], token: Token): void {
    const speaker = String(token.speaker ?? '')
    const last = to.at(-1)
    if (token.translation_status === 'translation') {
      const said = to.findLast((segment) => segment.speaker === speaker) ?? last
      if (said) said.translated += token.text
      return
    }
    if (last && last.speaker === speaker && (last.lang === (token.language ?? last.lang) || !last.lang)) {
      last.text += token.text
      last.lang ||= token.language ?? ''
      return
    }
    to.push({ speaker, lang: token.language ?? '', text: token.text, translated: '', at: Date.now() })
  }

  private close(count: number): void {
    for (const segment of this.open.splice(0, count)) {
      const line = { ...segment, text: segment.text.trim(), translated: segment.translated.trim() }
      // Without one, Ebox translates the line itself.
      if (addsMonth(line.text, line.translated)) line.translated = ''
      if (line.text) this.on.line(line)
    }
  }

  take(tokens: Token[]): void {
    for (const token of tokens) {
      if (!token.is_final) continue
      if (/^<(end|fin)>$/.test(token.text)) this.close(this.open.length)
      else this.add(this.open, token)
    }
    // A line someone else has followed is finished once its translation is in.
    while (this.open.length > 1 && this.open[0]!.translated) this.close(1)
    const last = this.open[0]
    if (this.open.length === 1 && last && last.text.length > LONG_LINE && last.translated && /[.!?。！？]\s*$/.test(last.text)) this.close(1)
    const guess = this.open.map((segment) => ({ ...segment }))
    for (const token of tokens) if (!token.is_final && !/^<(end|fin)>$/.test(token.text)) this.add(guess, token)
    this.on.live(guess.filter((segment) => segment.text.trim()))
  }

  /** The session is over: what is on screen is what was said. */
  flush(): void {
    this.close(this.open.length)
    this.on.live([])
  }
}

export type Interpreter = { hear: (pcm: Buffer) => void; finish: () => void }

/**
 * Opens a session billed to `userId`. `end` is called once: with a problem
 * when it broke off, without one after `finish`.
 */
export async function interpret(
  userId: number,
  pair: { a: Language; b: Language; speakers: boolean; speak: boolean },
  on: { ready: () => void; line: (segment: Segment) => void; live: (segments: Segment[]) => void; audio?: (pcm: Buffer) => void; end: (problem: Problem | null) => void },
  connect: typeof gatewaySocket = gatewaySocket
): Promise<Interpreter> {
  const segments = new Segments(on)
  let ready = false
  let finishing = false
  let over = false
  const end = (problem: Problem | null) => {
    if (over) return
    over = true
    segments.flush()
    on.end(problem)
    socket?.close()
  }
  let socket: WebSocket | undefined
  try {
    socket = await connect(userId, '/soniox/realtime')
  } catch (error) {
    const problem = voiceProblem(error)
    // Callers get the interpreter first, then hear that it ended.
    setImmediate(() => end(problem))
    return { hear: () => undefined, finish: () => undefined }
  }
  const open = socket
  open.on('close', () => end(finishing ? null : 'busy'))
  open.on('message', (data: Buffer) => {
    const message = JSON.parse(data.toString()) as { ready?: boolean; tokens?: Token[]; audio?: string; finished?: boolean; error?: string }
    if (message.ready) {
      ready = true
      if (finishing) open.send('')
      on.ready()
    }
    if (message.tokens) segments.take(message.tokens)
    if (message.audio) on.audio?.(Buffer.from(message.audio, 'base64'))
    if (message.error) end(voiceProblem(new Error(message.error)))
    if (message.finished) end(null)
  })
  open.send(
    JSON.stringify({
      language_hints: [pair.a, pair.b],
      enable_speaker_diarization: pair.speakers,
      translation: { type: 'two_way', language_a: pair.a, language_b: pair.b },
      ...(pair.speak ? { voice: VOICE } : {}),
    })
  )
  return {
    // The model takes speech at the speed it is spoken, so audio from before it was ready is not sent late.
    hear: (pcm) => {
      if (ready && !finishing && !over) open.send(pcm)
    },
    finish: () => {
      if (finishing || over) return
      finishing = true
      if (ready) open.send('')
      setTimeout(() => end(null), 5_000).unref()
    },
  }
}

/** The two languages a request asks for: Vietnamese and Chinese unless it says otherwise. */
export function languagePair(a: unknown, b: unknown): { a: Language; b: Language } {
  const first = isLanguage(a) ? a : 'vi'
  const second = isLanguage(b) && b !== first ? b : LANGUAGES.find((lang) => lang === (first === 'zh' ? 'vi' : 'zh'))!
  return { a: first, b: second }
}

/** One sentence in `lang` with the team's words, or null when it could not be translated. */
export async function corrected(userId: number, text: string, lang: Language, workspaceId: number | null): Promise<string | null> {
  try {
    return (await translateTexts(userId, [text], lang, workspaceId)).texts[0] ?? null
  } catch (error) {
    console.error('ebox voice translation failed:', error instanceof Error ? error.message : error)
    return null
  }
}

// ---- Two people, one phone ----

/** A phone left on the table stops being billed after this long without a word. */
const FACE_IDLE_MS = 3 * 60_000

/**
 * Interprets between two people sharing a phone. The page sends PCM16 mono at
 * 16 kHz and `{type:'done'}`; it receives `live` and `line` messages, `fix`
 * when the team's words change a translation, and binary PCM16 at 24 kHz to
 * play. Nothing is kept.
 */
export async function interpretFace(
  client: WebSocket,
  user: { id: number; workspace: number | null },
  options: { a: Language; b: Language; speak: boolean },
  connect: typeof gatewaySocket = gatewaySocket
): Promise<void> {
  let seq = 0
  let heard = Date.now()
  const terms = teamGlossary(user.workspace).length > 0
  const session = await interpret(
    user.id,
    { ...options, speakers: false },
    {
      ready: () => tell(client, { type: 'ready' }),
      live: (segments) => {
        if (segments.length > 0) heard = Date.now()
        const now = segments.at(-1)
        tell(client, { type: 'live', live: now ? { lang: now.lang, text: now.text.trim(), translated: now.translated.trim() } : null })
      },
      line: ({ lang, text, translated }) => {
        const id = ++seq
        tell(client, { type: 'line', line: { seq: id, lang, text, translated } })
        if (!terms && translated) return
        const other = lang === options.a ? options.b : options.a
        void corrected(user.id, text, other, user.workspace).then((better) => {
          if (better && better !== translated) tell(client, { type: 'fix', seq: id, translated: better })
        })
      },
      audio: (pcm) => client.readyState === client.OPEN && client.send(pcm),
      end: (problem) => {
        clearInterval(idle)
        tell(client, problem ? { type: 'problem', problem } : { type: 'done' })
        // The last sentence may still be on its way through the team's words.
        setTimeout(() => client.close(), problem ? 0 : 3_000).unref()
      },
    },
    connect
  )
  const idle = setInterval(() => {
    if (Date.now() - heard > FACE_IDLE_MS) session.finish()
  }, 10_000)
  listen(client, { audio: session.hear, message: (message) => message.type === 'done' && session.finish() })
  client.on('close', () => {
    clearInterval(idle)
    session.finish()
  })
}
