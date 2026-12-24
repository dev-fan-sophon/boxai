import { Check, CircleNotch, MicrophoneSlash, X } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { reportProblem } from '../funding'
import type { Problem } from '../api'
import { interfaceLanguage } from '../translation'
import { FRAME_MS, joinSpeech, MicError, nextMic, openMic, openVoice, SILENCE, whenOnline } from '../voice'
import type { Mic, VoiceSocket } from '../voice'
import { clockOf, OfflineTip, ProblemTip, VoiceTip, Wave } from './voice-parts'
import type { VoiceProblem } from './voice-parts'

/**
 * Speaking instead of typing. The words show as they are said and end up in
 * the message box, where the person reads them before sending. Sound that has
 * not become text yet stays in memory, so a dropped connection loses nothing.
 */

const RATE = 24_000
const MAX_FRAMES = (5 * 60_000) / FRAME_MS
const HUSH_FRAMES = 3_000 / FRAME_MS
const MAX_TRIES = 4

type View = {
  phase: 'off' | 'opening' | 'listening' | 'finishing'
  settled: string
  live: string
  seconds: number
  offline: boolean
  /** Nothing has been heard since it opened. */
  hush: boolean
  /** Another microphone to try. */
  other?: string
  problem: VoiceProblem | null
}
const OFF: View = { phase: 'off', settled: '', live: '', seconds: 0, offline: false, hush: false, problem: null }

type Run = {
  mic?: Mic
  socket?: VoiceSocket
  /** Sound the settled text does not cover yet. */
  frames: ArrayBuffer[]
  count: number
  heard: boolean
  /** Text settled by connections that have ended. */
  before: string
  settled: string
  live: string
  bytes: number
  finishing: boolean
  tries: number
  cancelRetry?: () => void
}

/** The microphone last chosen, kept while the page is open. */
let device: string | undefined

export type Dictation = View & { level: () => number; start: () => void; finish: () => void; cancel: () => void; switchMic: () => void }

export function useDictation(space: string | undefined, onDone: (text: string, terms: string[]) => void): Dictation {
  const [view, setView] = useState<View>(OFF)
  const run = useRef<Run | null>(null)
  const done = useRef(onDone)
  done.current = onDone
  const change = (next: Partial<View>) => setView((current) => ({ ...current, ...next }))

  /** Ends the recording; `text` goes to the message box. */
  const end = useCallback((current: Run, text: string, terms: string[], problem: VoiceProblem | null) => {
    if (run.current !== current) return
    run.current = null
    current.cancelRetry?.()
    current.socket?.close()
    current.mic?.close()
    setView({ ...OFF, problem })
    if (text) done.current(text, terms)
  }, [])

  const connect = useCallback(
    (current: Run) => {
      const words = () => joinSpeech(current.before, current.settled, current.live)
      const dropped = () => {
        if (run.current !== current) return
        current.socket?.close()
        // The next connection is sent only what has no settled text yet.
        while (current.bytes > 0 && current.frames.length > 0) current.bytes -= current.frames.shift()!.byteLength
        current.before = joinSpeech(current.before, current.settled)
        current.settled = ''
        current.bytes = 0
        current.tries += 1
        if (current.tries >= MAX_TRIES && navigator.onLine) return end(current, words(), [], 'failed')
        change({ offline: true })
        current.cancelRetry = whenOnline(() => run.current === current && connect(current), current.tries * 1000)
      }
      current.socket = openVoice(
        '/voice/dictation',
        { lang: interfaceLanguage(), space },
        {
          open: () => {
            change({ offline: false })
            current.frames.forEach((frame) => current.socket!.send(frame))
            if (current.finishing) current.socket!.send({ type: 'done' })
          },
          message: (message) => {
            if (message.type === 'text') {
              current.tries = 0
              current.settled = String(message.settled)
              current.live = String(message.live)
              current.bytes = Number(message.settled_bytes)
              change({ settled: joinSpeech(current.before, current.settled), live: current.live })
            } else if (message.type === 'done') {
              end(current, joinSpeech(current.before, String(message.text)), (message.terms as string[] | undefined) ?? [], null)
            } else if (message.type === 'problem') {
              // The model hung up: the same as a lost connection, and the sound is still here.
              if (message.problem === 'busy') return dropped()
              reportProblem(message.problem as Problem)
              end(current, words(), [], message.problem as Problem)
            }
          },
          close: dropped,
        }
      )
    },
    [space, end]
  )

  const listen = useCallback(async (current: Run) => {
    const mic = await openMic(
      RATE,
      (pcm) => {
        current.frames.push(pcm)
        current.socket?.send(pcm)
        current.count += 1
        if ((current.mic?.level() ?? 0) > SILENCE) current.heard = true
        change({ seconds: (current.count * FRAME_MS) / 1000, ...(current.heard ? { hush: false } : {}) })
        if (!current.heard && current.count === HUSH_FRAMES) void nextMic(current.mic?.device ?? '').then((other) => run.current === current && !current.heard && change({ hush: true, other }))
        if (current.count >= MAX_FRAMES) finishRun(current)
      },
      { device, onLost: () => finishRun(current) }
    )
    if (run.current !== current || current.finishing) return mic.close()
    current.mic?.close()
    current.mic = mic
  }, [])

  const finishRun = (current: Run) => {
    if (run.current !== current || current.finishing) return
    current.finishing = true
    current.mic?.close()
    // Nothing was said: there is nothing to wait for.
    if (!current.heard) return end(current, '', [], null)
    current.socket?.send({ type: 'done' })
    change({ phase: 'finishing', hush: false })
  }

  const start = useCallback(() => {
    if (run.current) return
    const current: Run = { frames: [], count: 0, heard: false, before: '', settled: '', live: '', bytes: 0, finishing: false, tries: 0 }
    run.current = current
    setView({ ...OFF, phase: 'opening' })
    listen(current).then(
      () => {
        if (run.current !== current) return
        change({ phase: 'listening' })
        connect(current)
      },
      (error: unknown) => {
        device = undefined
        end(current, '', [], error instanceof MicError ? error.problem : 'missing')
      }
    )
  }, [listen, connect, end])

  const finish = () => run.current && finishRun(run.current)
  const cancel = () => {
    const current = run.current
    if (!current) return setView(OFF)
    // After "done" the words count as said: giving up the wait keeps what is on screen.
    end(current, current.finishing ? joinSpeech(current.before, current.settled, current.live) : '', [], null)
  }
  const switchMic = () => {
    const current = run.current
    if (!current || !view.other) return
    device = view.other
    current.count = 0
    change({ hush: false, seconds: 0 })
    listen(current).catch(() => {
      device = undefined
      end(current, '', [], 'missing')
    })
  }

  useEffect(
    () => () => {
      const current = run.current
      run.current = null
      current?.cancelRetry?.()
      current?.socket?.close()
      current?.mic?.close()
    },
    []
  )
  const level = useCallback(() => run.current?.mic?.level() ?? 0, [])
  return { ...view, level, start, finish, cancel, switchMic }
}

/** What stands in the way of speaking, above the message box. */
export function DictationTip({ dictation }: { dictation: Dictation }) {
  const { t } = useTranslation()
  if (dictation.problem) return <ProblemTip problem={dictation.problem} onRetry={dictation.start} />
  if (dictation.offline) return <OfflineTip />
  if (!dictation.hush) return null
  return (
    <VoiceTip
      tone='wait'
      icon={<MicrophoneSlash size={20} weight='fill' />}
      title={t('Ebox hears nothing')}
      hint={dictation.other ? t('The microphone may be muted. Try another one.') : t('The microphone may be muted.')}
      action={dictation.other ? { label: t('Change microphone'), onClick: dictation.switchMic } : undefined}
    />
  )
}

/** The words so far, after what was already typed: grey ones may still change. */
export function DictationWords({ dictation, before }: { dictation: Dictation; before: string }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [dictation.settled, dictation.live])
  const settled = joinSpeech(before, dictation.settled)
  const live = joinSpeech(settled, dictation.live).slice(settled.length)
  return (
    <div ref={box} aria-live='polite' className='max-h-48 min-h-11 overflow-y-auto px-2.5 py-2 text-[16px] leading-6 whitespace-pre-wrap text-neutral-900 [overflow-wrap:anywhere]'>
      {settled}
      <span className='text-neutral-500'>{live}</span>
      {!dictation.settled && !dictation.live && <span className='text-neutral-500'> {dictation.phase === 'opening' ? t('Opening the microphone…') : t('Listening…')}</span>}
    </div>
  )
}

/** The message box's buttons while someone speaks: give up, the sound itself, and done. */
export function DictationBar({ dictation }: { dictation: Dictation }) {
  const { t } = useTranslation()
  const finishing = dictation.phase === 'finishing'
  return (
    <div className='flex items-center gap-2'>
      <button type='button' aria-label={t('Cancel')} onClick={dictation.cancel} className='t-press t-press--icon flex size-10 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-800'>
        <X size={20} />
      </button>
      <Wave level={dictation.level} bars={72} className={`flex-1 ${dictation.offline ? 'text-amber-500' : 'text-[#0a7cff]'}`} />
      <span className='shrink-0 text-[13px] text-neutral-500 tabular-nums'>{clockOf(dictation.seconds)}</span>
      <button
        type='button'
        autoFocus
        aria-label={t('Done speaking')}
        disabled={finishing}
        onClick={dictation.finish}
        className='t-press t-press--icon flex size-10 shrink-0 items-center justify-center rounded-full bg-[#0a7cff] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] disabled:opacity-60'
      >
        {finishing ? <CircleNotch size={18} className='animate-spin' /> : <Check size={18} weight='bold' />}
      </button>
    </div>
  )
}
