import { ArrowLeft, ArrowRight, CaretDown, Check as CheckIcon, CircleNotch, Microphone, Scales, Sparkle, Translate, UploadSimple, UsersThree, Waveform } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, LANGUAGE_NAMES, LANGUAGES, spaceApi } from '../api'
import type { Language, Me, OpenMeeting, SpacePerson } from '../api'
import { voiceApi } from '../api-voice'
import type { LiveLine, Meeting, MeetingLine, MeetingToDo } from '../api-voice'
import { formatDate, formatDay } from '../format'
import { DISTANCE, ease, MOTION, reduced } from '../motion'
import { interfaceLanguage, readerLanguage, useTranslatedMap } from '../translation'
import { MicError, openMic } from '../voice'
import type { MicProblem, VoiceFeatures } from '../voice'
import { Avatar } from './avatar'
import { message } from './box'
import { Button } from './button'
import { Check, Picker } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { nameColor } from './name-color'
import { ProblemNote } from './problem'
import { Sheet } from './sheet'
import { TranslatedText } from './translatable'
import { MEETING_RATE, useMeeting } from './use-meeting'
import { clockOf, OfflineTip, ProblemTip, VoiceTip, Wave } from './voice-parts'

const CARD = 'rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'
const AUDIO = 'audio/*,video/mp4,video/webm,.mp3,.m4a,.wav,.webm,.ogg,.mp4'

/** A meeting still open on the desk: going on, being written, or waiting for its chair. */
export function MeetingCard(props: { meeting: OpenMeeting; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  const current = props.meeting
  const live = current.state === 'live'
  const line = live
    ? current.recording
      ? t('Recording. Open it to read along in your language.')
      : t('Paused')
    : current.state === 'writing'
      ? t('Ebox is writing the minutes…')
      : current.state === 'failed'
        ? t('The minutes are not written yet')
        : t('The minutes are ready to confirm')
  return (
    <button type='button' onClick={() => props.onOpen(current.id)} className={`${CARD} t-hover flex w-full items-center gap-4 p-5 text-left [@media(hover:hover)]:hover:bg-ink/[0.02]`}>
      <span className={`relative flex size-12 shrink-0 items-center justify-center rounded-full ${live ? 'bg-rose-50 text-rose-600' : 'bg-violet-50 text-violet-700'}`}>
        {live ? <Waveform size={24} weight='bold' /> : <Sparkle size={22} weight='fill' />}
        {live && current.recording && <span className='box-live absolute top-0 right-0 size-3 rounded-full bg-rose-500 ring-2 ring-surface' />}
      </span>
      <span className='min-w-0 flex-1'>
        <span className='block truncate text-[17px] font-semibold text-neutral-950'>
          <TranslatedText text={current.title} />
        </span>
        <span className={`block text-[13px] text-neutral-500 ${current.state === 'writing' ? 't-shimmer' : ''}`}>
          {current.host_name} · {line}
        </span>
      </span>
      <ArrowRight size={18} className='shrink-0 text-neutral-500' />
    </button>
  )
}

/** How to have a meeting: record it here, share a phone, or hand over a recording. */
export function MeetingStart(props: {
  spaceId: string
  me: Me
  model: string
  features: VoiceFeatures
  onOpen: (id: string, record: boolean) => void
  onFace: () => void
  onOpenThread: (id: string) => void
}) {
  const { t } = useTranslation()
  const { features } = props
  const mine = interfaceLanguage()
  const [a, setA] = useState<Language>(mine)
  const [b, setB] = useState<Language>(mine === 'vi' ? 'zh' : 'vi')
  const [busy, setBusy] = useState<'meeting' | 'file' | null>(null)
  const [denied, setDenied] = useState<MicProblem | null>(null)
  const file = useRef<HTMLInputElement>(null)

  const start = async () => {
    setBusy('meeting')
    setDenied(null)
    try {
      // Ask for the microphone first, so a refusal leaves no empty meeting behind.
      const mic = await openMic(MEETING_RATE, () => undefined)
      mic.close()
      const meeting = await voiceApi.startMeeting(props.spaceId, { a, b })
      props.onOpen(meeting.id, true)
    } catch (error) {
      if (error instanceof MicError) setDenied(error.problem)
      else toast.error(t(message(error)))
      setBusy(null)
    }
  }
  const hand = async (recording: File) => {
    setBusy('file')
    try {
      const attachment = await api.upload(recording)
      const thread = await spaceApi.startTask(props.spaceId, t('Write the minutes of this recording, with who does what by when.'), [attachment.id], props.model)
      props.onOpenThread(thread.id)
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(null)
    }
  }

  const languages = LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))
  const option = 't-hover flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left disabled:opacity-60 [@media(hover:hover)]:hover:bg-ink/[0.02]'
  return (
    <section className={`${CARD} overflow-hidden`}>
      {features.meeting && (
        <div className='grid justify-items-center gap-1 px-5 pt-8 pb-7 text-center'>
          <button
            type='button'
            aria-label={t('Start the meeting')}
            disabled={busy !== null}
            onClick={() => void start()}
            className='t-press mb-3 flex size-20 items-center justify-center rounded-full bg-[#0a7cff] text-white shadow-[0_10px_28px_-8px_rgba(10,124,255,0.6)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a7cff]'
          >
            {busy === 'meeting' ? <CircleNotch size={30} className='animate-spin' /> : <Microphone size={32} weight='fill' />}
          </button>
          <h2 className='text-[19px] font-semibold tracking-[-0.01em] text-neutral-950'>{t('Start the meeting')}</h2>
          <p className='max-w-sm text-[14px] text-balance text-neutral-500'>{t('Everyone reads along in their own language. Ebox writes the minutes.')}</p>
          <div className='mt-4 flex items-center gap-2'>
            <Picker label={t('Language')} value={a} options={languages} onChange={(value) => (value === b && setB(a), setA(value as Language))} />
            <Translate size={16} className='text-neutral-500' aria-hidden />
            <Picker label={t('Language')} value={b} options={languages} onChange={(value) => (value === a && setA(b), setB(value as Language))} />
          </div>
          {denied && (
            <div className='mt-4 w-full max-w-lg text-left'>
              <ProblemTip problem={denied} onRetry={() => void start()} />
            </div>
          )}
        </div>
      )}
      <div className='grid border-t border-ink/[0.06] first:border-t-0 md:auto-cols-fr md:grid-flow-col md:divide-x md:divide-ink/[0.06]'>
        {features.face && (
          <button type='button' className={option} onClick={props.onFace}>
            <UsersThree size={20} className='shrink-0 text-neutral-500' />
            <span className='min-w-0'>
              <span className='block text-[14px] font-medium text-neutral-900'>{t('Face to face')}</span>
              <span className='block text-[13px] text-neutral-500'>{t('One phone between two people')}</span>
            </span>
          </button>
        )}
        <button type='button' className={option} disabled={busy !== null || !props.model} onClick={() => file.current?.click()}>
          {busy === 'file' ? <CircleNotch size={20} className='shrink-0 animate-spin text-neutral-500' /> : <UploadSimple size={20} className='shrink-0 text-neutral-500' />}
          <span className='min-w-0'>
            <span className='block text-[14px] font-medium text-neutral-900'>{t('Already over? Choose the recording')}</span>
            <span className='block text-[13px] text-neutral-500'>{t('mp3, m4a, or wav, up to 20 MB')}</span>
          </span>
        </button>
      </div>
      <input
        ref={file}
        type='file'
        accept={AUDIO}
        className='hidden'
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          event.target.value = ''
          if (chosen) void hand(chosen)
        }}
      />
    </section>
  )
}

/** Who each voice is: its name once given, else its number in the order they first spoke. */
function useVoices(meeting: Meeting | null, lines: MeetingLine[], live: LiveLine[]) {
  const { t } = useTranslation()
  return useMemo(() => {
    const bySaid = [...lines].sort((a, b) => a.seq - b.seq).map((line) => line.speaker)
    const keys = [...new Set([...bySaid, ...live.map((line) => line.speaker)])].filter(Boolean)
    return {
      unnamed: keys.filter((key) => !meeting?.speakers[key]),
      // Who does a to-do may be a voice or a name; a name someone's voice already has is that person.
      of: (key: string) => {
        const index = keys.indexOf(key)
        const known = meeting?.speakers[key] ?? Object.values(meeting?.speakers ?? {}).find((speaker) => speaker.name === key)
        const heard = /^\d+\.\d+$/.test(key)
        return { name: known?.name ?? (index >= 0 ? t('Speaker {{number}}', { number: index + 1 }) : heard ? t('Someone') : key), color: known?.id ?? index + 101, label: known || !heard ? undefined : index >= 0 ? String(index + 1) : '?' }
      },
    }
  }, [meeting, lines, live, t])
}
/** A text of the minutes with names where it holds voices, such as S1.2. */
const sayNames = (text: string, voices: Voices) => text.replace(/\bS(\d+\.\d+)\b/g, (_written, key: string) => voices.of(key).name)
type Voices = ReturnType<typeof useVoices>

function VoiceMark(props: { voices: Voices; voice: string }) {
  const { name, color, label } = props.voices.of(props.voice)
  return <Avatar id={color} name={label ?? (name || '?')} size='md' ring={false} />
}

/** One thing said: the reader's language large, what was actually said small below it. */
function Caption(props: { line: LiveLine | MeetingLine; shown?: string; lang: Language; voices: Voices; onName?: () => void; going?: boolean }) {
  const { line, voices } = props
  const { t } = useTranslation()
  const foreign = line.lang !== props.lang && readerLanguage().on
  const large = foreign && props.shown ? props.shown : line.text
  const { name, color } = voices.of(line.speaker)
  const unnamed = props.onName && line.speaker && voices.unnamed.includes(line.speaker)
  return (
    <div className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-3'>
      <VoiceMark voices={voices} voice={line.speaker} />
      <div className='min-w-0'>
        {line.speaker &&
          (unnamed ? (
            <button type='button' onClick={props.onName} className='t-hover -mx-1.5 rounded-md px-1.5 text-[13px] font-semibold text-[#0a6be0] underline decoration-dotted underline-offset-4 [@media(hover:hover)]:hover:bg-[#0a7cff]/[0.08]'>
              {name} · {t('Who is this?')}
            </button>
          ) : (
            <p className='text-[13px] font-semibold' style={{ color: nameColor(color) }}>
              {name}
            </p>
          ))}
        <p className={`text-[19px] leading-snug [overflow-wrap:anywhere] ${props.going ? 'text-neutral-500' : 'text-neutral-900'}`}>{large}</p>
        {foreign && props.shown && (
          <p lang={line.lang} className='mt-0.5 text-[13px] text-neutral-500 [overflow-wrap:anywhere]'>
            {line.text}
          </p>
        )}
      </div>
    </div>
  )
}

/** To-dos as they were heard; `onKeep` lets the chair leave one out. */
function ToDos(props: { todos: MeetingToDo[]; voices: Voices; onKeep?: (id: string, keep: boolean) => void }) {
  const tr = useTranslatedMap(props.todos.map((todo) => sayNames(todo.what, props.voices)))
  const quiet = reduced()
  return (
    <ul>
      <AnimatePresence initial={false}>
        {props.todos.map((todo) => {
          const who = todo.who ? props.voices.of(todo.who) : null
          const body = (
            <span className={`flex min-w-0 flex-1 items-center gap-3 transition-opacity ${todo.keep ? '' : 'opacity-45'}`}>
              {todo.who ? <VoiceMark voices={props.voices} voice={todo.who} /> : <span className='size-8 shrink-0 rounded-full border border-dashed border-ink/[0.2]' />}
              <span className='min-w-0'>
                <span className={`block text-[15px] text-neutral-900 [overflow-wrap:anywhere] ${todo.keep ? '' : 'line-through'}`}>{tr(sayNames(todo.what, props.voices))}</span>
                <span className='block text-[13px] text-neutral-500'>{[who?.name, todo.due && formatDay(todo.due)].filter(Boolean).join(' · ')}</span>
              </span>
            </span>
          )
          return (
            <motion.li
              key={todo.id}
              initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.base }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={ease(MOTION.listEnter, quiet)}
              className='flex min-h-14 items-center border-t border-ink/[0.05] py-2 first:border-t-0'
            >
              {props.onKeep ? (
                <Check checked={todo.keep} onChange={(keep) => props.onKeep!(todo.id, keep)}>
                  {body}
                </Check>
              ) : (
                body
              )}
            </motion.li>
          )
        })}
      </AnimatePresence>
    </ul>
  )
}

/** Whose voice this is; every line and to-do of that voice follows. */
function NameVoice(props: { meeting: Meeting; voice: string; name: string; people: SpacePerson[]; sample?: string; onClose: () => void; onNamed: (meeting: Meeting) => void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const give = async (who: { user_id: number } | { name: string }) => {
    setBusy(true)
    try {
      props.onNamed(await voiceApi.nameSpeaker(props.meeting.id, props.voice, who))
      props.onClose()
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <Sheet label={t('Who is {{name}}?', { name: props.name })} onClose={props.onClose}>
      <div className='grid gap-4 px-5 pb-6'>
        <h2 className='pr-10 text-[19px] font-semibold tracking-[-0.01em] text-neutral-950'>{t('Who is {{name}}?', { name: props.name })}</h2>
        {props.sample && <p className='rounded-2xl bg-ink/[0.04] px-4 py-3 text-[14px] text-neutral-600 [overflow-wrap:anywhere]'>“{props.sample}”</p>}
        <div className='grid gap-1'>
          {props.people.map((person) => (
            <button key={person.user_id} type='button' disabled={busy} onClick={() => void give({ user_id: person.user_id })} className='t-hover flex min-h-12 items-center gap-3 rounded-xl px-2 text-left text-[15px] text-neutral-900 [@media(hover:hover)]:hover:bg-ink/[0.04]'>
              <Avatar id={person.user_id} name={person.name} size='md' ring={false} />
              {person.name}
            </button>
          ))}
        </div>
        <form
          className='flex gap-2'
          onSubmit={(event) => {
            event.preventDefault()
            if (typed.trim()) void give({ name: typed.trim() })
          }}
        >
          <input value={typed} maxLength={60} onChange={(event) => setTyped(event.target.value)} aria-label={t('Someone else’s name')} placeholder={t('Someone else’s name')} className='h-11 min-w-0 flex-1 rounded-xl bg-ink/[0.05] px-3.5 text-neutral-900 outline-none placeholder:text-neutral-500 focus:ring-2 focus:ring-[#0a7cff]/40' />
          <Button type='submit' disabled={busy || !typed.trim()}>
            {t('Save')}
          </Button>
        </form>
      </div>
    </Sheet>
  )
}

/** One meeting: live captions while it goes on, then its minutes to confirm. */
export function MeetingView(props: { id: string; me: Me; people: SpacePerson[]; record: boolean; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const lang = interfaceLanguage()
  const live = useMeeting(props.id, lang)
  const { meeting, lines, record } = live
  const voices = useVoices(meeting, lines, live.live)
  const [naming, setNaming] = useState<string | null>(null)
  const [ending, setEnding] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [transcript, setTranscript] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const host = meeting?.host_id === props.me.id
  const chair = meeting?.can_confirm === true
  const going = meeting?.state === 'live'

  // Whoever just pressed start is recording as soon as the meeting is open.
  const begun = useRef(false)
  useEffect(() => {
    if (!props.record || !going || begun.current) return
    begun.current = true
    record()
  }, [props.record, going, record])
  useEffect(() => {
    if (!going) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [going])
  useEffect(() => {
    if (stick.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [lines, live.live, live.texts])
  const { onChanged } = props
  useEffect(() => {
    if (meeting?.state) onChanged()
  }, [meeting?.state, onChanged])

  const end = async () => {
    setEnding(true)
    try {
      await live.end()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setEnding(false)
    }
  }

  const back = (
    <button type='button' aria-label={t('Back')} onClick={props.onClose} className='t-press t-press--icon flex size-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-ink/[0.05]'>
      <ArrowLeft size={20} />
    </button>
  )
  if (live.lost) {
    return (
      <div className='flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center'>
        <p className='text-[15px] text-neutral-600'>{t('This meeting cannot be opened.')}</p>
        <Button onClick={props.onClose}>{t('Back')}</Button>
      </div>
    )
  }
  if (!meeting) {
    return (
      <div className='mx-auto grid w-full max-w-3xl gap-4 px-4 pt-6' aria-busy>
        <div className='h-10 w-60 animate-pulse rounded-xl bg-ink/[0.04]' />
        <div className='h-64 animate-pulse rounded-[20px] bg-ink/[0.04]' />
      </div>
    )
  }
  const name = naming !== null && (
    <NameVoice meeting={meeting} voice={naming} name={voices.of(naming).name} people={props.people} sample={lines.find((line) => line.speaker === naming)?.text} onClose={() => setNaming(null)} onNamed={(next) => live.accept({ meeting: next })} />
  )

  if (going) {
    return (
      <div className='flex min-h-0 flex-1 flex-col'>
        <div className='flex items-center gap-2 border-b border-ink/[0.06] px-2 pb-2.5 md:px-4'>
          {back}
          <div className='min-w-0 flex-1'>
            <h1 className='truncate text-[16px] font-semibold text-neutral-950'>
              <TranslatedText text={meeting.title} />
            </h1>
            <p role='status' className='flex items-center gap-1.5 text-[13px] text-neutral-500'>
              <span className={`size-2 shrink-0 rounded-full ${live.recording ? 'box-live bg-rose-500' : 'bg-neutral-300'}`} />
              {live.recording ? t('Recording') : live.mine ? t('Opening the microphone…') : t('Paused')}
              <span className='tabular-nums'>{clockOf((now - meeting.created_at) / 1000)}</span>
            </p>
          </div>
          {live.mine && <Wave level={live.level} bars={14} className='hidden text-[#0a7cff] sm:flex' />}
          {host && !live.mine && (
            <Button size='sm' variant='primary' onClick={record}>
              <Microphone size={15} weight='fill' className='mr-1.5' />
              {t('Record here')}
            </Button>
          )}
          {chair && (
            <Button size='sm' disabled={ending} onClick={() => void end()}>
              {ending && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
              {t('End the meeting')}
            </Button>
          )}
        </div>
        <div className='grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1'>
          <div
            ref={scroller}
            onScroll={(event) => {
              const element = event.currentTarget
              stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
            }}
            className='min-h-0 overflow-y-auto px-4 py-5 md:px-8'
          >
            <div className='mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-6'>
              {live.offline && (live.mine ? <OfflineTip /> : <VoiceTip tone='wait' title={t('Reconnecting…')} />)}
              {live.problem && <ProblemTip problem={live.problem} onRetry={record} />}
              {live.quiet && <VoiceTip tone='wait' title={t('Paused, because nobody spoke for 10 minutes')} action={{ label: t('Go on'), onClick: record }} />}
              {lines.map((line) => (
                <div key={line.seq} className='box-reveal'>
                  <Caption line={line} shown={live.texts[line.seq]} lang={lang} voices={voices} onName={chair ? () => setNaming(line.speaker) : undefined} />
                </div>
              ))}
              {live.live.map((line, index) => (
                <Caption key={`live-${index}`} going line={line} shown={line.translated} lang={lang} voices={voices} />
              ))}
              {lines.length === 0 && live.live.length === 0 && (
                <div className='grid justify-items-center gap-3 py-16 text-center'>
                  <Wave level={live.level} bars={24} className='text-[#0a7cff]' />
                  <p className='max-w-xs text-[15px] text-balance text-neutral-500'>{t('What people say shows here, in your language.')}</p>
                </div>
              )}
            </div>
          </div>
          <aside className='max-h-52 overflow-y-auto border-t border-ink/[0.06] bg-surface px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:max-h-none lg:border-t-0 lg:border-l lg:px-5 lg:py-5'>
            <h2 className='flex items-center gap-1.5 text-[13px] font-semibold text-violet-700'>
              <Sparkle size={14} weight='fill' />
              {t('To-dos Ebox heard')}
            </h2>
            {live.todos.length > 0 ? <ToDos todos={live.todos} voices={voices} /> : <p className='mt-2 text-[14px] text-neutral-500'>{t('Who does what by when shows up here.')}</p>}
          </aside>
        </div>
        {name}
      </div>
    )
  }

  const kept = live.todos.filter((todo) => todo.keep).length
  const summary = sayNames(meeting.minutes?.summary[lang] ?? Object.values(meeting.minutes?.summary ?? {})[0] ?? '', voices)
  const title =
    meeting.state === 'writing'
      ? t('Ebox is writing the minutes…')
      : meeting.state === 'failed'
        ? t('The minutes are not written yet')
        : meeting.state === 'empty'
          ? t('Nobody said anything, so nothing was kept.')
          : meeting.state === 'published'
            ? kept > 0
              ? t('Published. {{count}} to-dos are with their owners.', { count: kept })
              : t('Published')
            : t('The minutes are ready')
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-[max(env(safe-area-inset-bottom),2rem)] md:px-6'>
        <header className='flex items-start gap-2 pt-1'>
          <span className='-ml-2'>{back}</span>
          <div className='min-w-0 pt-1.5'>
            <p className='truncate text-[14px] text-neutral-500'>
              <TranslatedText text={meeting.title} /> · {formatDate(meeting.created_at)}
            </p>
            <h1 aria-live='polite' className={`mt-0.5 text-[24px] leading-snug font-semibold tracking-[-0.02em] text-balance text-neutral-950 ${meeting.state === 'writing' ? 't-shimmer' : ''}`}>
              {title}
            </h1>
          </div>
        </header>
        {meeting.state === 'writing' && (
          <div className='grid gap-4' aria-hidden>
            {[24, 36].map((height) => (
              <div key={height} className='animate-pulse rounded-[20px] bg-ink/[0.04]' style={{ height: `${height * 4}px` }} />
            ))}
          </div>
        )}
        {meeting.state === 'failed' && <ProblemNote what={t('Everything said is kept.')} problem={meeting.problem} busy={ending} retry={t('Write them again')} onRetry={chair ? () => void end() : undefined} />}
        {meeting.minutes && (meeting.state === 'review' || meeting.state === 'published') && (
          <>
            {chair && meeting.state === 'review' && voices.unnamed.length > 0 && (
              <section className={`${CARD} box-reveal flex flex-wrap items-center gap-2 p-4`}>
                <span className='mr-1 text-[14px] font-medium text-neutral-900'>{t('Who was speaking?')}</span>
                {voices.unnamed.map((key) => (
                  <Button key={key} size='sm' onClick={() => setNaming(key)}>
                    {voices.of(key).name}
                  </Button>
                ))}
              </section>
            )}
            {summary && <p className='box-reveal px-1 text-[17px] leading-relaxed text-neutral-800'>{meeting.minutes.summary[lang] ? summary : <TranslatedText text={summary} />}</p>}
            {meeting.minutes.decisions.length > 0 && (
              <section className={`${CARD} box-reveal p-5`}>
                <h2 className='text-[13px] font-semibold text-neutral-500'>{t('Decisions')}</h2>
                <ul className='mt-2 grid gap-3'>
                  {meeting.minutes.decisions.map((decision, index) => (
                    <li key={index} className='flex gap-3 text-[16px] font-medium text-neutral-900'>
                      <Scales size={20} weight='duotone' className='mt-0.5 shrink-0 text-[#0a7cff]' />
                      <span className='min-w-0'>
                        <TranslatedText text={sayNames(decision, voices)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {live.todos.length > 0 && (
              <section className={`${CARD} box-reveal px-5 py-4`}>
                <h2 className='text-[13px] font-semibold text-neutral-500'>{t('To-dos')}</h2>
                <ToDos
                  todos={live.todos}
                  voices={voices}
                  onKeep={
                    chair && meeting.state === 'review'
                      ? (id, keep) => {
                          live.accept({ todos: live.todos.map((todo) => (todo.id === id ? { ...todo, keep } : todo)) })
                          voiceApi.keepToDo(meeting.id, id, keep).then(
                            (todos) => live.accept({ todos }),
                            (error: unknown) => {
                              live.accept({ todos: live.todos })
                              toast.error(t(message(error)))
                            }
                          )
                        }
                      : undefined
                  }
                />
              </section>
            )}
            {meeting.state === 'review' &&
              (chair ? <Confirm id={meeting.id} count={kept} onDone={(next) => live.accept({ meeting: next })} /> : <p className='px-1 text-[14px] text-neutral-500'>{t('Waiting for {{name}} to confirm', { name: meeting.host_name })}</p>)}
            {meeting.minutes.points.length > 0 && (
              <section className='box-reveal px-1'>
                <h2 className='text-[13px] font-semibold text-neutral-500'>{t('Also discussed')}</h2>
                <ul className='mt-1.5 grid gap-1.5 text-[15px] text-neutral-700'>
                  {meeting.minutes.points.map((point, index) => (
                    <li key={index} className='flex gap-2.5'>
                      <span className='mt-2.5 size-1 shrink-0 rounded-full bg-neutral-400' />
                      <TranslatedText text={sayNames(point, voices)} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {lines.length > 0 && (
          <section className={`${CARD} overflow-hidden`}>
            <button type='button' aria-expanded={transcript} onClick={() => setTranscript(!transcript)} className='t-hover flex min-h-13 w-full items-center gap-2 px-5 text-left text-[14px] font-medium text-neutral-900 [@media(hover:hover)]:hover:bg-ink/[0.02]'>
              {t('What was said')}
              <span className='font-normal text-neutral-500 tabular-nums'>{lines.length}</span>
              <CaretDown size={15} className={`ml-auto text-neutral-500 transition-[rotate] duration-(--motion-collapse) ease-out ${transcript ? 'rotate-180' : ''}`} />
            </button>
            {transcript && (
              <div className='grid gap-5 border-t border-ink/[0.05] p-5'>
                {lines.map((line) => (
                  <Caption key={line.seq} line={line} shown={live.texts[line.seq]} lang={lang} voices={voices} onName={chair && meeting.state === 'review' ? () => setNaming(line.speaker) : undefined} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      {name}
    </div>
  )
}

function Confirm(props: { id: string; count: number; onDone: (meeting: Meeting) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    setBusy(true)
    try {
      props.onDone(await voiceApi.confirmMeeting(props.id))
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <div className='box-reveal flex flex-wrap items-center gap-x-4 gap-y-2'>
      <Button variant='primary' disabled={busy} onClick={() => void confirm()}>
        {busy ? <CircleNotch size={15} className='t-spinner mr-1.5 animate-spin' /> : <CheckIcon size={16} weight='bold' className='mr-1.5' />}
        {t('Confirm and publish')}
      </Button>
      {props.count > 0 && <span className='text-[13px] text-neutral-500'>{t('Each to-do goes to its owner.')}</span>}
    </div>
  )
}
