import { ArrowRight, PhoneX, WifiSlash } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { watchThread } from '../api'
import type { AssistantMessage, Me, Problem, View } from '../api'
import { reportProblem } from '../funding'
import { interfaceLanguage } from '../translation'
import { keepAwake, MicError, openMic, openPlayer, openVoice, whenOnline } from '../voice'
import type { Mic, Player, VoiceSocket } from '../voice'
import { Button } from './button'
import { Transcript } from './transcript'
import { ProblemTip, VoiceTip } from './voice-parts'
import type { VoiceProblem } from './voice-parts'

/**
 * A call with Ebox. The ear gets the short answer; what Ebox's agent found or
 * prepared shows below as the same cards a task has, and anything that sends,
 * approves, or pays waits there for a tap.
 */

const RATE = 24_000
const MAX_TRIES = 3

/** Steps such as looking through files are left out: the status line already says Ebox is on it. */
const CARDS = new Set(['publish_artifact', 'ask_user', 'generate_image', 'generate_video', 'generate_document', 'suggest_task_change', 'draft_task'])
/** An answer of plain sentences is heard already; one with a list, a table, or a link is worth reading too. */
const WORTH_READING = /^\s*([-*+|#]|\d+[.)])\s?|\]\(/m
const cardsOnly = (message: AssistantMessage): AssistantMessage => ({ ...message, content: message.content.filter((part) => (part.type === 'text' ? WORTH_READING.test(part.text) : part.type === 'toolCall' && CARDS.has(part.name))) })
/** What a person hears starts with a word, though the transcript may cut a turn at a comma. */
const cleaned = (text: string) => text.replace(/^[\s,，、.。;；]+/, '').trimEnd()

type Said = { who: 'me' | 'ebox'; text: string }
type Line = { mic?: Mic; player?: Player; socket?: VoiceSocket; tries: number; cancelRetry?: () => void; thread?: string }

export function VoiceCall(props: {
  me: Me
  model: string
  /** The task to talk in; without one, the first request starts a task on `space`. */
  thread?: string
  space?: string
  /** The call is over; `thread` is the task it worked in. */
  onClose: (thread: string | undefined) => void
}) {
  const { t } = useTranslation()
  const { model, space } = props
  const [phase, setPhase] = useState<'opening' | 'open' | 'idle' | 'failed'>('opening')
  const [said, setSaid] = useState<Said[]>([])
  const [working, setWorking] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState<VoiceProblem | null>(null)
  const [thread, setThread] = useState(props.thread)
  const [view, setView] = useState<View | null>(null)
  // What the task held before the call stays out of it.
  const [since, setSince] = useState<number | null>(props.thread ? null : 0)
  const line = useRef<Line | null>(null)
  const orb = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const first = useRef(props.thread)

  const stop = useCallback(() => {
    const current = line.current
    line.current = null
    current?.cancelRetry?.()
    current?.socket?.close()
    current?.mic?.close()
    current?.player?.close()
  }, [])

  const start = useCallback(() => {
    const current: Line = { tries: 0, thread: line.current?.thread ?? first.current }
    stop()
    line.current = current
    setPhase('opening')
    setProblem(null)
    setOffline(false)
    const live = () => line.current === current
    const over = (next: 'idle' | 'failed', why: VoiceProblem | null) => {
      if (!live()) return
      first.current = current.thread
      stop()
      setWorking(false)
      setPhase(next)
      setProblem(why)
    }
    const connect = () => {
      const dropped = () => {
        if (!live()) return
        current.socket?.close()
        current.player?.hush()
        current.tries += 1
        setWorking(false)
        if (current.tries >= MAX_TRIES && navigator.onLine) return over('failed', 'failed')
        setOffline(true)
        current.cancelRetry = whenOnline(() => live() && connect(), current.tries * 1000)
      }
      current.socket = openVoice(
        '/voice/call',
        { thread: current.thread, space, model, lang: interfaceLanguage() },
        {
          audio: (pcm) => current.player?.play(pcm),
          message: (message) => {
            if (!live()) return
            switch (message.type) {
              case 'ready':
                current.tries = 0
                setOffline(false)
                return setPhase('open')
              case 'said': {
                const who = message.who as Said['who']
                // They started talking over Ebox: what it had queued is no longer worth hearing.
                if (who === 'me' && (current.player?.left() ?? 0) > 0.4) current.player!.hush()
                return setSaid((list) => {
                  const last = list.at(-1)
                  return last?.who === who ? [...list.slice(0, -1), { who, text: last.text + String(message.delta ?? '') }] : [...list, { who, text: String(message.delta ?? '') }]
                })
              }
              case 'working':
                return setWorking(message.working === true)
              case 'thread':
                current.thread = String(message.id)
                return setThread(current.thread)
              case 'note':
                return reportProblem(message.problem as Problem)
              case 'idle':
              case 'done':
                return over('idle', null)
              case 'problem':
                if (message.problem === 'busy') return dropped()
                reportProblem(message.problem as Problem)
                return over('failed', message.problem as Problem)
            }
          },
          close: dropped,
        }
      )
    }
    openMic(RATE, (pcm) => current.socket?.send(pcm), { onLost: () => over('idle', null) }).then(
      (mic) => {
        if (!live()) return mic.close()
        current.mic = mic
        current.player = openPlayer()
        connect()
      },
      (error: unknown) => over('failed', error instanceof MicError ? error.problem : 'missing')
    )
  }, [model, space, stop])

  useEffect(() => {
    start()
    const sleep = keepAwake()
    return () => {
      sleep()
      stop()
    }
  }, [start, stop])

  // The orb moves with whoever is heard.
  useEffect(() => {
    const timer = setInterval(() => {
      const talking = line.current?.player?.talking() ?? false
      setSpeaking(talking)
      const level = talking ? 0.12 + Math.random() * 0.1 : (line.current?.mic?.level() ?? 0)
      if (orb.current) orb.current.style.scale = String(1 + Math.min(0.14, level * 0.8))
    }, 120)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!thread) return
    return watchThread(
      thread,
      (next) => {
        setSince((known) => known ?? next.entries.at(-1)?.id ?? 0)
        setView(next)
      },
      () => undefined
    )
  }, [thread])
  const entries = (view?.entries ?? [])
    .filter((entry) => since !== null && entry.id > since && entry.kind !== 'boxai.user')
    .map((entry) => ({ ...entry, model: entry.model?.map((message) => (message.role === 'assistant' ? cardsOnly(message) : message)) }))
    // A step left out would still leave its gap.
    .filter((entry) => !entry.model?.length || entry.model.some((message) => message.role !== 'assistant' || message.content.length > 0 || message.stopReason === 'error'))
  const partial = view?.live.generation?.message
  const writing = partial && cardsOnly(partial)
  const shown = entries.some((entry) => entry.model?.some((message) => message.role === 'assistant' && (message.content.length > 0 || message.stopReason === 'error')))
  const results = view && (shown || (writing?.content.length ?? 0) > 0)

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [view])

  const { onClose } = props
  const hangUp = useCallback(() => {
    const used = line.current?.thread ?? first.current
    line.current?.socket?.send({ type: 'done' })
    stop()
    onClose(used)
  }, [onClose, stop])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && hangUp()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hangUp])

  const over = phase === 'idle' || phase === 'failed'
  const small = said.length > 0 || Boolean(results)
  return createPortal(
    <div role='dialog' aria-modal aria-label={t('Talk with Ebox')} className='voice-stage fixed inset-0 z-50 flex flex-col bg-canvas pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]'>
      <div className='grid justify-items-center gap-3 px-4 pt-4'>
        <div
          ref={orb}
          aria-hidden
          className={`rounded-full transition-[width,height,scale,opacity] duration-(--motion-sheet-enter) ease-out ${small ? 'size-16' : 'size-32'} ${over ? 'opacity-40' : ''} ${working ? 'bg-[radial-gradient(circle_at_35%_30%,#c9b2ff,#6d28d9_65%)]' : 'bg-[radial-gradient(circle_at_35%_30%,#8cc4ff,#0a7cff_65%)]'}`}
        />
        <p role='status' className={`text-[14px] text-neutral-600 ${working || phase === 'opening' ? 't-shimmer' : ''}`}>
          {phase === 'idle'
            ? t('Ebox hung up because it was quiet')
            : phase === 'failed'
              ? t('The call ended')
              : phase === 'opening'
                ? t('Calling Ebox…')
                : speaking
                  ? t('Speaking')
                  : working
                    ? t('Looking into it…')
                    : t('Listening. You can interrupt any time.')}
        </p>
      </div>
      {/* The exchange going on now; what was said before is in the task. */}
      <div className='mx-auto grid max-h-[35dvh] w-full max-w-2xl shrink-0 grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto px-5 pt-5 pb-2 text-center' aria-live='polite'>
        {said.slice(-2).map((item, index) => (
          <p key={Math.max(0, said.length - 2) + index} className={`box-reveal text-[18px] leading-relaxed text-balance ${item.who === 'me' ? 'text-neutral-500' : 'font-medium text-neutral-900'}`}>
            {cleaned(item.text)}
          </p>
        ))}
      </div>
      <div ref={scroller} className='min-h-0 flex-1 overflow-y-auto'>
        {results && thread && (
          <div className='mx-auto w-full max-w-2xl px-5 py-3'>
            <div className='box-reveal rounded-[20px] border border-ink/[0.06] bg-surface p-4'>
              <Transcript threadId={thread} entries={entries} live={{ ...view.live, generation: writing && writing.content.length > 0 ? { ...view.live.generation!, message: writing } : undefined }} me={props.me} />
            </div>
          </div>
        )}
      </div>
      <div className='mx-auto grid w-full max-w-2xl gap-3 px-5'>
        {offline && !over && <VoiceTip tone='wait' icon={<WifiSlash size={20} weight='fill' />} title={t('Reconnecting…')} hint={t('Say the last part again once it is back.')} />}
        {problem && <ProblemTip problem={problem} onRetry={start} />}
        <div className='flex items-center justify-center gap-3 pt-1'>
          {over ? (
            <>
              {!problem && <Button onClick={start}>{t('Keep talking')}</Button>}
              <Button variant='primary' onClick={hangUp}>
                {thread ? t('Open the task') : t('Close')}
                {thread && <ArrowRight size={15} className='ml-1.5' />}
              </Button>
            </>
          ) : (
            <button
              type='button'
              autoFocus
              aria-label={t('End the call')}
              onClick={hangUp}
              className='t-press t-press--icon flex size-14 items-center justify-center rounded-full bg-rose-600 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] dark:bg-[#d1123f]'
            >
              <PhoneX size={24} weight='fill' />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
