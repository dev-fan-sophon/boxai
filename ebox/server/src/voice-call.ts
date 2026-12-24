import type { WebSocket } from 'ws'

import type { GatewayUser } from './gateway.ts'
import type { Language } from './prefs.ts'
import type { Problem } from './problems.ts'
import { gatewaySocket, listen, tell, voiceProblem } from './voice.ts'

/**
 * Talking with Ebox. GPT-Live holds the conversation and hands every request
 * to Ebox's own agent, which works in an ordinary task with the person's own
 * access. The voice model has no tools: what it cannot answer from the
 * conversation it gets from the agent, and nothing is sent, approved, or paid
 * by speaking.
 */

export const LIVE_MODEL = 'gpt-live-1.2'
/** An open line is billed by the minute, so a silent one hangs up. */
const IDLE_MS = 90_000
/** What one spoken answer may hold; the screen has the rest. */
const MAX_SPOKEN = 900

const NAMES: Record<Language, string> = { en: 'English', vi: 'Vietnamese', zh: 'Chinese', fr: 'French', ru: 'Russian', ja: 'Japanese' }

const instructions = (person: { name: string; lang: Language; desk: string | null; keywords: string[] }) => `You are Ebox, a colleague at ${person.name}'s company, talking with them by voice. They may have their hands full.
Speak ${NAMES[person.lang]} unless they speak another language; then follow them. Keep every turn to one or two short sentences, lead with the answer, and say amounts and dates the way people say them.
Delegate every request about the company: tasks, approvals, expenses, files, people, dates, drafting a message, or anything to look up or change. You have no company information yourself, so never guess a name, a number, or a status. While the work runs, say briefly what is being checked, then wait.
When results arrive, say what matters most first and mention that the details are on the screen. Never say something was sent, approved, or paid: such steps wait for a tap on the screen, so ask them to tap there.
Answer greetings and small talk yourself.${person.desk ? `\nThey are looking at the desk "${person.desk}".` : ''}${person.keywords.length > 0 ? `\nNames and words they may use: ${person.keywords.slice(0, 60).join(', ')}.` : ''}`

/** Text for the ear: no Markdown, tables, links or code, cut at a sentence. */
export function forSpeech(markdown: string): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .split('\n')
    .filter((line) => !/^\s*\|/.test(line))
    .join('\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|[-*+>]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= MAX_SPOKEN) return text
  const cut = text.slice(0, MAX_SPOKEN)
  const end = Math.max(...['. ', '。', '! ', '？', '！', '? '].map((mark) => cut.lastIndexOf(mark)))
  return end > MAX_SPOKEN / 3 ? cut.slice(0, end + 1).trim() : cut
}

/** Ebox's agent for this call: runs what the person asked, and gives the answer once the task is idle. */
export type Ask = (request: string) => Promise<{ answer: string; problem: Problem | null }>

type LiveEvent = { type?: string; delta?: string; delegation?: { id?: string }; error?: unknown }

/**
 * The page sends PCM16 mono at 24 kHz and `{type:'done'}`; it receives
 * binary PCM16 at 24 kHz to play, `said` (who, and the words as they come),
 * `working` while the agent works, and `done`, `idle` or a `problem` at the
 * end.
 */
export async function talk(
  client: WebSocket,
  user: GatewayUser,
  options: { lang: Language; desk: string | null; keywords: string[]; ask: Ask },
  connect: typeof gatewaySocket = gatewaySocket
): Promise<void> {
  let upstream: WebSocket | undefined
  let started = false
  let over = false
  let heard = Date.now()
  /** What the person said since their last request was handed on. */
  let request = ''
  let working = 0
  let ending: string | null = null

  const end = (message: unknown) => {
    if (over) return
    over = true
    clearInterval(idle)
    tell(client, message)
    client.close()
    upstream?.close()
  }
  const send = (event: Record<string, unknown>) => {
    if (upstream?.readyState === upstream?.OPEN) upstream?.send(JSON.stringify(event))
  }
  const hangUp = (reason: string) => {
    if (over || ending) return
    ending = reason
    if (!started) return end({ type: reason })
    send({ type: 'session.close' })
    setTimeout(() => end({ type: reason }), 3_000).unref()
  }
  const idle = setInterval(() => {
    if (working === 0 && Date.now() - heard > IDLE_MS) hangUp('idle')
  }, 5_000)

  listen(client, {
    audio: (pcm) => {
      if (started && !ending) send({ type: 'session.input_audio.append', audio: pcm.toString('base64') })
    },
    message: (message) => message.type === 'done' && hangUp('done'),
  })
  client.on('close', () => hangUp('done'))
  try {
    upstream = await connect(user.id, `/live/sessions?model=${LIVE_MODEL}`)
  } catch (error) {
    return end({ type: 'problem', problem: voiceProblem(error) })
  }
  if (over || ending) return upstream.close()

  const work = async (id: string) => {
    const wanted = request.trim()
    request = ''
    // The model hands over a moment before the last words are written down.
    if (!wanted) return void send({ type: 'session.commentary.append', delegation_id: id, content: 'The request did not come through. Ask them to say it again.' })
    working += 1
    tell(client, { type: 'working', working: true })
    try {
      const { answer, problem } = await options.ask(wanted)
      const content = problem ? 'This could not be done now; the screen says why.' : forSpeech(answer) || 'It is done; the result is on the screen.'
      send({ type: 'session.commentary.append', delegation_id: id, content })
      if (problem) tell(client, { type: 'note', problem })
    } catch (error) {
      console.error('ebox voice request failed:', error instanceof Error ? error.message : error)
      send({ type: 'session.commentary.append', delegation_id: id, content: 'This could not be done now. Suggest trying again or typing it.' })
    } finally {
      working -= 1
      heard = Date.now()
      if (working === 0) tell(client, { type: 'working', working: false })
    }
  }

  upstream.on('close', () => end(ending ? { type: ending } : { type: 'problem', problem: 'busy' }))
  upstream.on('message', (data: Buffer) => {
    const event = JSON.parse(data.toString()) as LiveEvent
    switch (event.type) {
      case 'session.started':
        started = true
        tell(client, { type: 'ready' })
        return
      case 'session.output_audio.delta':
        if (client.readyState === client.OPEN) client.send(Buffer.from(event.delta ?? '', 'base64'))
        return
      case 'session.input_transcript.delta':
        heard = Date.now()
        request += event.delta ?? ''
        return tell(client, { type: 'said', who: 'me', delta: event.delta })
      case 'session.output_transcript.delta':
        heard = Date.now()
        return tell(client, { type: 'said', who: 'ebox', delta: event.delta })
      case 'session.delegation.created':
        return void work(event.delegation?.id ?? '')
      case 'session.closed':
        return end({ type: ending ?? 'done' })
      case 'error':
        // Most are about one event and leave the session open; a fatal one closes it.
        return void console.error('ebox live voice:', JSON.stringify(event.error).slice(0, 300))
    }
    if (event.error) end({ type: 'problem', problem: voiceProblem(new Error(typeof event.error === 'string' ? event.error : JSON.stringify(event.error))) })
  })
  send({
    type: 'session.start',
    session: {
      model: LIVE_MODEL,
      instructions: instructions({ name: user.username, lang: options.lang, desk: options.desk, keywords: options.keywords }),
      input: [],
      audio: { format: { type: 'audio/pcm', rate: 24_000 }, output: { voice: 'marin' } },
      delegation: { type: 'client' },
    },
  })
}
