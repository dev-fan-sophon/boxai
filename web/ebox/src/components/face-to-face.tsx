import { Check, CircleNotch, Microphone, SpeakerHigh, SpeakerSlash, Stop, X } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { LANGUAGE_NAMES, LANGUAGES } from '../api'
import type { Language, Problem } from '../api'
import { voiceApi } from '../api-voice'
import { reportProblem } from '../funding'
import i18n from '../i18n'
import { interfaceLanguage } from '../translation'
import { keepAwake, MicError, openMic, openPlayer, openVoice, whenOnline } from '../voice'
import type { Mic, Player, VoiceSocket } from '../voice'
import { Button } from './button'
import { Picker } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { ProblemTip, Wave } from './voice-parts'
import type { VoiceProblem } from './voice-parts'

/**
 * One phone between two people. Each reads their own half in their own
 * language; the far half is turned around for whoever sits across. Nothing is
 * kept unless they ask for it.
 */

const RATE = 16_000
const MAX_TRIES = 3

type Spoken = { key: string; lang: string; text: string; translated: string }
type Line = { mic?: Mic; player?: Player; socket?: VoiceSocket; tries: number; session: number; cancelRetry?: () => void }

export function FaceToFace(props: { spaceId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation()
  const { onClose } = props
  const [mine, setMine] = useState<Language>(interfaceLanguage)
  const [theirs, setTheirs] = useState<Language>(() => (interfaceLanguage() === 'vi' ? 'zh' : 'vi'))
  const [sound, setSound] = useState(true)
  const [phase, setPhase] = useState<'ready' | 'opening' | 'live' | 'after' | 'saved'>('ready')
  const [lines, setLines] = useState<Spoken[]>([])
  const [live, setLive] = useState<Omit<Spoken, 'key'> | null>(null)
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState<VoiceProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const line = useRef<Line | null>(null)
  const sessions = useRef(0)

  /** Lets go of the microphone and the voice; the socket stays for the last corrections unless `all`. */
  const release = useCallback((all: boolean) => {
    const current = line.current
    if (!current) return
    current.cancelRetry?.()
    current.mic?.close()
    current.mic = undefined
    if (!all) return
    current.socket?.close()
    current.player?.close()
    line.current = null
  }, [])
  useEffect(() => () => release(true), [release])
  const active = phase === 'opening' || phase === 'live'
  useEffect(() => (active ? keepAwake() : undefined), [active])

  const start = (speak = sound) => {
    release(true)
    const current: Line = { tries: 0, session: 0 }
    line.current = current
    setPhase('opening')
    setProblem(null)
    setOffline(false)
    setLive(null)
    const running = () => line.current === current
    const over = (why: VoiceProblem | null) => {
      if (!running()) return
      release(true)
      setOffline(false)
      setLive(null)
      setProblem(why)
      setPhase('after')
    }
    const connect = () => {
      current.session = ++sessions.current
      const session = current.session
      const dropped = () => {
        // After the end only corrections were still coming.
        if (!running() || !current.mic) return
        current.socket?.close()
        current.tries += 1
        if (current.tries >= MAX_TRIES && navigator.onLine) return over('failed')
        setOffline(true)
        current.cancelRetry = whenOnline(() => running() && connect(), current.tries * 1000)
      }
      current.socket = openVoice(
        '/voice/face',
        { a: theirs, b: mine, speak: speak ? '1' : null },
        {
          audio: (pcm) => current.player?.play(pcm),
          message: (message) => {
            if (message.type === 'ready') {
              current.tries = 0
              setOffline(false)
              setPhase('live')
            } else if (message.type === 'live') setLive(message.live as Omit<Spoken, 'key'> | null)
            else if (message.type === 'line') {
              const { seq, ...spoken } = message.line as Omit<Spoken, 'key'> & { seq: number }
              setLines((list) => [...list, { ...spoken, key: `${session}.${seq}` }])
            } else if (message.type === 'fix') {
              setLines((list) => list.map((item) => (item.key === `${session}.${message.seq}` ? { ...item, translated: String(message.translated) } : item)))
            } else if (message.type === 'done') {
              // It went quiet, or they pressed stop.
              release(false)
              setLive(null)
              setPhase('after')
            } else if (message.type === 'problem') {
              if (message.problem === 'busy') return dropped()
              reportProblem(message.problem as Problem)
              over(message.problem as Problem)
            }
          },
          close: dropped,
        }
      )
    }
    openMic(RATE, (pcm) => current.socket?.send(pcm), { onLost: () => finish() }).then(
      (mic) => {
        if (!running()) return mic.close()
        current.mic = mic
        current.player = openPlayer()
        connect()
      },
      (error: unknown) => over(error instanceof MicError ? error.problem : 'missing')
    )
  }

  const finish = () => {
    line.current?.socket?.send({ type: 'done' })
    release(false)
    setOffline(false)
    setPhase('after')
  }

  const level = useCallback(() => line.current?.mic?.level() ?? 0, [])

  const toggleSound = () => {
    setSound(!sound)
    // The voice is part of the session, so switching it starts a new one.
    if (active) start(!sound)
  }

  const keep = async () => {
    setSaving(true)
    try {
      await voiceApi.keepConversation(props.spaceId, lines.map(({ text, translated }) => ({ text, translated })))
      setPhase('saved')
      props.onSaved()
    } catch (error) {
      toast.error(t(error instanceof Error ? error.message : String(error)))
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const now = live?.text ? live : lines.at(-1)
  const half = (lang: Language, far: boolean) => {
    // Each half speaks its reader's language, whatever the phone's owner uses.
    const say = i18n.getFixedT(lang)
    const own = now?.lang === lang
    return (
      <section lang={lang} className={`flex min-h-0 flex-col justify-center gap-2 overflow-hidden px-6 py-5 ${far ? 'rotate-180 bg-[#0a7cff]/[0.08] md:rotate-0' : ''}`}>
        {phase === 'ready' ? (
          <>
            <Picker
              label={say('Language')}
              className='h-10 w-fit bg-surface'
              value={lang}
              onChange={(value) => {
                const next = value as Language
                if (far) {
                  if (next === mine) setMine(theirs)
                  setTheirs(next)
                } else {
                  if (next === theirs) setTheirs(mine)
                  setMine(next)
                }
              }}
              options={LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))}
            />
            <p className='text-[24px] leading-snug font-semibold text-balance text-neutral-900'>{say('Speak and the other side reads it in their language')}</p>
          </>
        ) : (
          <>
            <p aria-live='polite' className={`max-h-[70%] overflow-y-auto text-[24px] leading-snug font-semibold [overflow-wrap:anywhere] md:text-[30px] ${live?.text ? 'text-neutral-600' : 'text-neutral-900'}`}>
              {now ? (own ? now.text : now.translated || '…') : say('Go ahead, speak')}
            </p>
            {now && <p className='text-[14px] text-neutral-600'>{own ? say('You said') : say('Translation')}</p>}
          </>
        )}
      </section>
    )
  }

  const round = 't-press t-press--icon flex size-12 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff]'
  return createPortal(
    <div role='dialog' aria-modal aria-label={t('Face to face')} className='voice-stage fixed inset-0 z-50 grid grid-rows-[minmax(0,1fr)_auto_minmax(0,1fr)] bg-canvas pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:grid-cols-2 md:grid-rows-[minmax(0,1fr)_auto]'>
      {half(theirs, true)}
      <div className='border-y border-ink/[0.07] bg-surface px-3 py-3 md:order-last md:col-span-2'>
        {problem && (
          <div className='mx-auto mb-3 max-w-xl'>
            <ProblemTip problem={problem} onRetry={() => start()} />
          </div>
        )}
        {offline && <p role='status' className='mb-2 text-center text-[13px] font-medium text-amber-700'>{t('Reconnecting…')} {t('Say the last part again once it is back.')}</p>}
        <div className='flex items-center justify-center gap-3'>
          {phase === 'after' || phase === 'saved' ? (
            <>
              {phase === 'saved' ? (
                <span className='flex items-center gap-1.5 text-[14px] text-emerald-700'>
                  <Check size={16} weight='bold' /> {t('Kept in Files')}
                </span>
              ) : (
                lines.length > 0 && (
                  <Button disabled={saving} onClick={() => void keep()}>
                    {saving && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
                    {t('Keep a record')}
                  </Button>
                )
              )}
              {phase === 'after' && !problem && (
                <Button variant='primary' onClick={() => start()}>
                  {t('Speak again')}
                </Button>
              )}
              <Button onClick={onClose}>{t('Close')}</Button>
            </>
          ) : (
            <>
              <button type='button' aria-label={t('Read translations aloud')} aria-pressed={sound} onClick={toggleSound} className={`${round} bg-ink/[0.06] text-neutral-800`}>
                {sound ? <SpeakerHigh size={20} /> : <SpeakerSlash size={20} />}
              </button>
              {active ? (
                <button type='button' aria-label={t('Stop')} onClick={finish} className={`${round} size-14 bg-rose-600 text-white dark:bg-[#d1123f]`}>
                  <Stop size={22} weight='fill' />
                </button>
              ) : (
                <button type='button' autoFocus aria-label={t('Start interpreting')} onClick={() => start()} className={`${round} size-14 bg-[#0a7cff] text-white`}>
                  <Microphone size={24} weight='fill' />
                </button>
              )}
              {active ? (
                <span className='flex w-12 justify-center'>
                  {phase === 'opening' ? <CircleNotch size={20} className='animate-spin text-neutral-500' /> : <Wave level={level} bars={8} className='text-[#0a7cff]' />}
                </span>
              ) : (
                <button type='button' aria-label={t('Close')} onClick={onClose} className={`${round} bg-ink/[0.06] text-neutral-800`}>
                  <X size={20} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {half(mine, false)}
    </div>,
    document.body
  )
}
