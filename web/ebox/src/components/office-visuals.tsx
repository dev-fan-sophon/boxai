import { Check, CheckCircle, FileText, Package, X } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi } from '../api'
import type { BoxField, BoxState, SpaceRecord } from '../api'
import { officeApi } from '../api-office'
import type { Learner, LeaveDays, LeaveKind, LeaveOverview, LeaveRequest } from '../api-office'
import { formatDay } from '../format'
import { MOTION, ease, reduced } from '../motion'
import { Avatar } from './avatar'
import { isFinal, message, stageLabel, vnDay } from './box'
import { Button } from './button'
import { monthWords, moneyIn, periodKey, Quiet } from './desk-visuals'
import type { VisualProps } from './desk-visuals'
import { optionLabel } from './field-value'
import { daysUntil } from './file-kinds'
import { toast } from './liquid-glass/glass-toast'
import { SubtleNumber } from './subtle-number'
import { TranslatedText } from './translatable'

/**
 * Four more pictures a desk can lead with: who is off when, who has finished
 * a course, what the company owns and whether it was seen, and money spent
 * against its budget. Like the others, every part opens what it stands for.
 */

/** What the leave and training desks keep beside their tasks; null until it loads. */
export type OfficeData = { leave: LeaveOverview | null; courses: { thread_id: string; learners: Learner[] }[] | null }

export function useOffice(spaceId: string, type: string, stamp: number): OfficeData {
  const [data, setData] = useState<OfficeData>({ leave: null, courses: null })
  useEffect(() => {
    if (type === 'away') officeApi.leave(spaceId).then((leave) => setData((current) => ({ ...current, leave })), () => undefined)
    if (type === 'learning') officeApi.courses(spaceId).then((courses) => setData((current) => ({ ...current, courses })), () => undefined)
  }, [spaceId, type, stamp])
  return data
}

/* ---- Who is off ---- */

export const LEAVE_WORDS: Record<LeaveKind, { label: string; tone: string }> = {
  annual: { label: 'Annual leave', tone: 'bg-[#0a7cff]' },
  sick: { label: 'Sick leave', tone: 'bg-rose-500' },
  personal: { label: 'Personal leave', tone: 'bg-amber-500' },
  maternity: { label: 'Maternity leave', tone: 'bg-violet-500' },
  other: { label: 'Other leave', tone: 'bg-neutral-400' },
}
const DAY = 24 * 60 * 60 * 1000
const WINDOW = 35
const dayAt = (start: string, offset: number) => new Date(Date.parse(start) + offset * DAY).toISOString().slice(0, 10)

/** People with leave approved for today. */
export const offToday = (leave: LeaveOverview): LeaveDays[] => {
  const today = vnDay(Date.now())
  return [...(leave.me ? [leave.me] : []), ...leave.people].filter((person) => person.requests.some((item) => item.stage === 'approved' && item.from <= today && item.to >= today))
}

/** Someone's own year: what is left as a ring, or the days taken when no balance is on file. */
export function LeaveBalance(props: { days: LeaveDays }) {
  const { t } = useTranslation()
  const { days } = props
  const kinds = (Object.keys(LEAVE_WORDS) as LeaveKind[]).filter((kind) => days.taken[kind] > 0)
  const r = 40
  const length = 2 * Math.PI * r
  const share = days.entitlement ? Math.max(0, Math.min(1, (days.left ?? 0) / days.entitlement)) : 0
  return (
    <div className='flex items-center gap-5'>
      <span className='relative size-24 shrink-0'>
        <svg viewBox='0 0 96 96' className='size-24 -rotate-90' aria-hidden>
          <circle cx={48} cy={48} r={r} fill='none' strokeWidth={9} className='stroke-ink/[0.07]' />
          {share > 0 && <circle cx={48} cy={48} r={r} fill='none' strokeWidth={9} strokeLinecap='round' className='box-ring stroke-[#0a7cff]' strokeDasharray={length} strokeDashoffset={length * (1 - share)} />}
        </svg>
        <span className='absolute inset-0 flex flex-col items-center justify-center'>
          <SubtleNumber value={days.left ?? days.taken.annual} className='text-[24px] leading-none font-semibold text-neutral-950' />
          <span className='mt-1 max-w-16 text-center text-[11px] leading-[1.15] text-neutral-500'>{days.left === null ? t('days taken') : t('days left')}</span>
        </span>
      </span>
      <ul className='grid min-w-0 gap-1 text-[13px] text-neutral-600'>
        {days.entitlement !== null && <li className='tabular-nums'>{t('{{count}} days a year', { count: days.entitlement })}</li>}
        {kinds.map((kind) => (
          <li key={kind} className='flex items-center gap-1.5'>
            <span className={`size-2 shrink-0 rounded-full ${LEAVE_WORDS[kind].tone}`} />
            <span className='truncate'>{t(LEAVE_WORDS[kind].label)}</span>
            <span className='font-medium text-neutral-900 tabular-nums'>{days.taken[kind]}</span>
          </li>
        ))}
        {days.waiting > 0 && <li className='text-amber-700 tabular-nums'>{t('{{count}} days waiting for approval', { count: days.waiting })}</li>}
      </ul>
    </div>
  )
}

export function AwayVisual(props: VisualProps & { leave: LeaveOverview | null; meId: number }) {
  const { t, i18n } = useTranslation()
  const { leave } = props
  if (!leave) return <div className='h-40 animate-pulse rounded-2xl bg-ink/[0.04]' aria-busy />
  const today = vnDay(Date.now())
  // Weeks start on Monday, so a weekend is always the end of a column.
  const start = dayAt(today, -((new Date(today).getUTCDay() + 6) % 7))
  const end = dayAt(start, WINDOW - 1)
  const inside = (item: LeaveRequest) => item.to >= start && item.from <= end
  const people = [...(leave.me ? [leave.me] : []), ...leave.people]
  const rows = people.filter((person) => person.requests.some(inside)).sort((a, b) => Number(b.user_id === props.meId) - Number(a.user_id === props.meId) || a.requests.find(inside)!.from.localeCompare(b.requests.find(inside)!.from))
  const others = leave.people.filter((person) => !rows.includes(person) && person.entitlement !== null)
  const at = (day: string) => Math.max(0, Math.min(WINDOW, (Date.parse(day) - Date.parse(start)) / DAY))
  const used = (person: LeaveDays) => (person.entitlement === null ? t('{{count}} days taken', { count: person.taken.annual }) : `${person.taken.annual} / ${person.entitlement}`)
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-6'>
      {leave.me && (leave.me.entitlement !== null || leave.people.length === 0) && <LeaveBalance days={leave.me} />}
      {rows.length === 0 ? (
        <Quiet>{t('Nobody is off in the next five weeks.')}</Quiet>
      ) : (
        <div className='grid grid-cols-[minmax(0,1fr)] gap-1'>
          <div className='grid grid-cols-[6.5rem_minmax(0,1fr)] md:grid-cols-[11rem_minmax(0,1fr)]' aria-hidden>
            <span />
            <span className='grid grid-cols-5 text-[12px] text-neutral-500 tabular-nums'>
              {[0, 7, 14, 21, 28].map((offset) => (
                <span key={offset} className='border-l border-ink/[0.07] pb-1.5 pl-1.5'>
                  {new Date(dayAt(start, offset)).toLocaleDateString(i18n.language, { day: 'numeric', month: 'numeric', timeZone: 'UTC' })}
                </span>
              ))}
            </span>
          </div>
          <ul className='grid grid-cols-[minmax(0,1fr)]'>
            {rows.slice(0, 14).map((person) => (
              <li key={person.user_id} className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-stretch md:grid-cols-[11rem_minmax(0,1fr)]'>
                <span className='flex min-w-0 items-center gap-2 pr-2'>
                  <Avatar id={person.user_id} name={person.name} size='xs' ring={false} />
                  <span className='min-w-0'>
                    <span className='block truncate text-[13px] font-medium text-neutral-900'>{person.user_id === props.meId ? t('You') : person.name}</span>
                    <span className='block truncate text-[11px] text-neutral-500 tabular-nums'>{used(person)}</span>
                  </span>
                </span>
                <span className='relative grid h-11 grid-cols-5'>
                  {[0, 1, 2, 3, 4].map((week) => (
                    <span key={week} className='relative border-l border-ink/[0.07]' aria-hidden>
                      <span className='absolute inset-y-0 right-0 w-[28.57%] bg-ink/[0.025]' />
                    </span>
                  ))}
                  <span className='absolute inset-y-0 w-0.5 bg-[#0a7cff]/50' style={{ left: `${(at(today) / WINDOW) * 100}%` }} aria-hidden />
                  {person.requests.filter(inside).map((item) => {
                    const left = at(item.from)
                    const width = Math.min(WINDOW, at(item.to) + 1) - left
                    const label = `${t(LEAVE_WORDS[item.kind].label)} · ${formatDay(item.from)}${item.to === item.from ? '' : ` – ${formatDay(item.to)}`} · ${t(stageLabel(props.state.definition, item.stage))}`
                    return (
                      <button
                        key={item.number}
                        type='button'
                        title={label}
                        aria-label={`${person.name}: ${label}`}
                        onClick={() => props.onOpen(item.thread_id)}
                        className={`box-bar absolute top-2 h-7 min-w-2 rounded-lg ${item.stage === 'approved' ? LEAVE_WORDS[item.kind].tone : 'border-2 border-dashed border-amber-500 bg-amber-50'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] [@media(hover:hover)]:hover:brightness-95`}
                        style={{ left: `${(left / WINDOW) * 100}%`, width: `${(width / WINDOW) * 100}%` }}
                      />
                    )
                  })}
                </span>
              </li>
            ))}
          </ul>
          <p className='mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-neutral-500'>
            {[...new Set(rows.flatMap((person) => person.requests.filter((item) => inside(item) && item.stage === 'approved').map((item) => item.kind)))].map((kind) => (
              <span key={kind} className='flex items-center gap-1.5'>
                <span className={`size-2 rounded-full ${LEAVE_WORDS[kind].tone}`} />
                {t(LEAVE_WORDS[kind].label)}
              </span>
            ))}
            {rows.some((person) => person.requests.some((item) => inside(item) && item.stage === 'requested')) && (
              <span className='flex items-center gap-1.5'>
                <span className='size-2 rounded-full border border-dashed border-amber-500' />
                {t('Waiting for approval')}
              </span>
            )}
          </p>
        </div>
      )}
      {others.length > 0 && (
        <ul className='flex flex-wrap gap-1.5 border-t border-ink/[0.06] pt-4' aria-label={t('Annual leave this year')}>
          {others.slice(0, 24).map((person) => (
            <li key={person.user_id} className='flex items-center gap-1.5 rounded-full bg-ink/[0.04] py-1 pr-2.5 pl-1 text-[12px] text-neutral-600'>
              <Avatar id={person.user_id} name={person.name} size='xs' ring={false} />
              {person.name}
              <span className='font-medium text-neutral-900 tabular-nums'>{used(person)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---- Who has finished ---- */

export function LearningVisual(props: VisualProps & { courses: OfficeData['courses'] }) {
  const { t } = useTranslation()
  const { definition } = props.state
  const learnersOf = (id: string) => props.courses?.find((course) => course.thread_id === id)?.learners ?? []
  const out = props.tasks.filter((task) => learnersOf(task.thread_id).length > 0).sort((a, b) => Number(isFinal(definition, a.stage)) - Number(isFinal(definition, b.stage)) || b.updated_at - a.updated_at)
  const making = props.tasks.filter((task) => !isFinal(definition, task.stage) && learnersOf(task.thread_id).length === 0)
  if (out.length + making.length === 0) return <Quiet>{t('No course in progress.')}</Quiet>
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-5'>
      {out.slice(0, 6).map((task) => {
        const learners = learnersOf(task.thread_id)
        const done = learners.filter((person) => person.finished_at).length
        const due = typeof task.fields.finish_by === 'string' ? task.fields.finish_by : null
        const late = due !== null && daysUntil(due) < 0 && done < learners.length
        return (
          <section key={task.thread_id} className='grid grid-cols-[minmax(0,1fr)] gap-2'>
            <button type='button' onClick={() => props.onOpen(task.thread_id)} className='flex min-w-0 items-baseline gap-3 text-left'>
              <span className='min-w-0 flex-1 truncate text-[15px] font-semibold text-neutral-900 [@media(hover:hover)]:hover:underline'>{task.title}</span>
              {due && <span className={`shrink-0 text-[12px] tabular-nums ${late ? 'font-medium text-rose-600' : 'text-neutral-500'}`}>{t('Due {{date}}', { date: formatDay(due) })}</span>}
              <span className='shrink-0 text-[13px] font-medium text-neutral-900 tabular-nums'>
                <SubtleNumber value={done} /> / {learners.length}
              </span>
            </button>
            <span className='block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]' aria-hidden>
              <span className='box-bar block h-full rounded-full bg-emerald-500' style={{ transform: `scaleX(${done / learners.length})` }} />
            </span>
            <ul className='flex flex-wrap gap-1.5'>
              {learners.slice(0, 40).map((person) => {
                const state = person.finished_at ? t('finished') : person.opened_at ? t('reading') : t('not opened')
                return (
                  <li
                    key={person.user_id}
                    title={`${person.name}: ${state}`}
                    className={`flex items-center gap-1 rounded-full py-1 pr-2.5 pl-1.5 text-[12px] ${person.finished_at ? 'bg-emerald-50 text-emerald-800' : person.opened_at ? 'bg-[#0a7cff]/[0.08] text-[#0a62cc]' : 'bg-ink/[0.04] text-neutral-500'}`}
                  >
                    {person.finished_at ? <CheckCircle size={14} weight='fill' /> : <span className={`mx-0.5 size-2 rounded-full ${person.opened_at ? 'bg-[#0a7cff]' : 'border border-neutral-400'}`} />}
                    {person.name}
                    <span className='sr-only'>{state}</span>
                  </li>
                )
              })}
              {learners.length > 40 && <li className='py-1 text-[12px] text-neutral-500'>+{learners.length - 40}</li>}
            </ul>
          </section>
        )
      })}
      {making.length > 0 && (
        <ul className={`flex flex-wrap gap-2 ${out.length > 0 ? 'border-t border-ink/[0.06] pt-4' : ''}`} aria-label={t('Being prepared')}>
          {making.slice(0, 8).map((task) => (
            <li key={task.thread_id} className='max-w-full'>
              <button type='button' onClick={() => props.onOpen(task.thread_id)} className='t-hover flex max-w-full items-center gap-2 rounded-2xl border border-ink/[0.08] py-2 pr-3.5 pl-2.5 text-left [@media(hover:hover)]:hover:border-[#0a7cff]'>
                <FileText size={18} weight='duotone' className={props.running.has(task.thread_id) ? 'shrink-0 text-[#0a7cff]' : 'shrink-0 text-neutral-500'} />
                <span className='min-w-0'>
                  <span className='block truncate text-[13px] font-medium text-neutral-900'>{task.title || t('Untitled task')}</span>
                  <span className={`block text-[12px] ${props.running.has(task.thread_id) ? 't-shimmer text-neutral-500' : 'text-neutral-500'}`}>{t(stageLabel(definition, task.stage))}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---- What the company owns ---- */

const CONDITION_TONES = ['bg-emerald-500', 'bg-[#0a7cff]/50', 'bg-amber-500', 'bg-rose-500', 'bg-neutral-300']
const textOf = (record: SpaceRecord, id: string) => (typeof record.values[id] === 'string' ? (record.values[id] as string) : '')
const seenThisMonth = (record: SpaceRecord) => textOf(record, 'checked').slice(0, 7) === vnDay(Date.now()).slice(0, 7)

/** Assets still owned, by the condition field's options; the template's last option is written off. */
export function assetsOf(state: BoxState) {
  const field = state.definition.records?.fields.find((item) => item.id === 'condition')
  const options = field?.options ?? []
  const all = state.records.filter((record) => record.state === 'active')
  const owned = all.filter((record) => options.length < 5 || textOf(record, 'condition') !== options[4])
  return { field, options, owned, missing: owned.filter((record) => options.length === 5 && textOf(record, 'condition') === options[3]) }
}

export function AssetsVisual(props: VisualProps & { spaceId: string; canCount: boolean; onRecord: (id: string) => void; onRecords: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const [counting, setCounting] = useState(false)
  const { field, options, owned } = assetsOf(props.state)
  if (owned.length === 0) return <Quiet onClick={props.onRecords}>{t('No assets on file yet.')}</Quiet>
  const parts = options.slice(0, 4).map((option, index) => ({ option, tone: CONDITION_TONES[index]!, records: owned.filter((record) => textOf(record, 'condition') === option) })).filter((part) => part.records.length > 0)
  const seen = owned.filter(seenThisMonth).length
  const kinds = new Map<string, SpaceRecord[]>()
  for (const record of owned) kinds.set(textOf(record, 'category'), [...(kinds.get(textOf(record, 'category')) ?? []), record])
  if (counting) return <StockTake spaceId={props.spaceId} records={owned} field={field} onRecord={props.onRecord} onChanged={props.onChanged} onClose={() => setCounting(false)} />
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-5'>
      {parts.length > 0 && (
        <div>
          <div className='flex h-3.5 gap-0.5 overflow-hidden rounded-full' aria-hidden>
            {parts.map((part) => (
              <span key={part.option} className={`box-bar h-full min-w-1.5 ${part.tone}`} style={{ flexGrow: part.records.length, flexBasis: 0 }} />
            ))}
          </div>
          <p className='mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-neutral-500'>
            {parts.map((part) => (
              <span key={part.option} className='flex items-center gap-1.5'>
                <span className={`size-2 rounded-full ${part.tone}`} />
                {optionLabel(field, part.option)}
                <SubtleNumber value={part.records.length} className='font-medium text-neutral-900' />
              </span>
            ))}
          </p>
        </div>
      )}
      <ul className='grid grid-cols-2 gap-2 md:grid-cols-4'>
        {[...kinds]
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 8)
          .map(([kind, records]) => (
            <li key={kind}>
              <button type='button' onClick={props.onRecords} className='t-hover flex w-full min-w-0 items-center gap-2.5 rounded-2xl bg-ink/[0.035] px-3 py-3 text-left [@media(hover:hover)]:hover:bg-ink/[0.06]'>
                <Package size={20} weight='duotone' className='shrink-0 text-neutral-600' />
                <span className='min-w-0'>
                  <span className='block text-[17px] leading-tight font-semibold text-neutral-900 tabular-nums'>{records.length}</span>
                  <span className='block truncate text-[12px] text-neutral-500'>{kind ? <TranslatedText text={kind} /> : t('Other')}</span>
                </span>
              </button>
            </li>
          ))}
      </ul>
      <div className='flex flex-wrap items-center gap-4 border-t border-ink/[0.06] pt-4'>
        <span className='min-w-40 flex-1'>
          <span className='flex items-baseline justify-between text-[13px] text-neutral-500'>
            {t('Seen this month')}
            <span className='font-medium text-neutral-900 tabular-nums'>
              {seen} / {owned.length}
            </span>
          </span>
          <span className='mt-1.5 block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]' aria-hidden>
            <span className='box-bar block h-full rounded-full bg-emerald-500' style={{ transform: `scaleX(${seen / owned.length})` }} />
          </span>
        </span>
        {props.canCount && field && <Button onClick={() => setCounting(true)}>{seen > 0 && seen < owned.length ? t('Continue the stock-take') : t('Start the stock-take')}</Button>}
      </div>
    </div>
  )
}

/** The list walked through a room at a time: seen, or missing, with one tap each. */
function StockTake(props: { spaceId: string; records: SpaceRecord[]; field: BoxField | undefined; onRecord: (id: string) => void; onChanged: () => void; onClose: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [place, setPlace] = useState<string | null>(null)
  const quiet = reduced()
  const options = props.field?.options ?? []
  const missing = options.length === 5 ? options[3] : undefined
  const settled = (record: SpaceRecord) => seenThisMonth(record)
  const places = [...new Set(props.records.map((record) => textOf(record, 'place')))].sort((a, b) => a.localeCompare(b))
  const here = place ?? places.find((name) => props.records.some((record) => textOf(record, 'place') === name && !settled(record))) ?? places[0] ?? ''
  const list = props.records.filter((record) => textOf(record, 'place') === here)
  const left = props.records.filter((record) => !settled(record)).length
  const mark = (record: SpaceRecord, gone: boolean) => {
    setBusy(record.id)
    const found = !gone && textOf(record, 'condition') === missing
    boxApi
      .editRecord(props.spaceId, record.id, { values: { checked: vnDay(Date.now()), ...(gone ? { condition: missing } : found ? { condition: options[0] } : {}) }, version: record.version })
      .then(props.onChanged, (error: unknown) => toast.error(t(message(error))))
      .finally(() => setBusy(null))
  }
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-4'>
      <div className='flex items-center gap-3'>
        <h2 className='min-w-0 flex-1 text-[15px] font-semibold text-neutral-900'>{left === 0 ? t('Everything has been checked') : t('{{count}} left to check', { count: left })}</h2>
        <Button size='sm' variant={left === 0 ? 'primary' : 'secondary'} onClick={props.onClose}>
          {t('Done')}
        </Button>
      </div>
      {places.length > 1 && (
        <div className='-mx-5 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]'>
          {places.map((name) => {
            const open = props.records.filter((record) => textOf(record, 'place') === name && !settled(record)).length
            return (
              <button
                key={name}
                type='button'
                aria-pressed={name === here}
                onClick={() => setPlace(name)}
                className={`t-press flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] ${name === here ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}
              >
                {name ? <TranslatedText text={name} /> : t('No place')}
                {open === 0 ? <Check size={13} weight='bold' className='text-emerald-500' /> : <span className='opacity-60 tabular-nums'>{open}</span>}
              </button>
            )
          })}
        </div>
      )}
      <ul className='-mx-2 divide-y divide-ink/[0.06]'>
        <AnimatePresence initial={false}>
          {list.map((record) => {
            const gone = missing !== undefined && textOf(record, 'condition') === missing
            const done = settled(record)
            return (
              <motion.li key={record.id} layout={quiet ? false : 'position'} transition={ease(MOTION.collapse, quiet)} className='flex items-center gap-3 px-2 py-2.5'>
                <button type='button' onClick={() => props.onRecord(record.id)} className='min-w-0 flex-1 text-left'>
                  <span className='block truncate text-[14px] font-medium text-neutral-900'>{record.title}</span>
                  <span className='block truncate text-[12px] text-neutral-500'>{[textOf(record, 'code'), textOf(record, 'holder')].filter(Boolean).join(' · ')}</span>
                </button>
                {missing && (
                  <button
                    type='button'
                    aria-pressed={done && gone}
                    aria-label={`${record.title}: ${optionLabel(props.field, missing)}`}
                    disabled={busy !== null}
                    onClick={() => mark(record, true)}
                    className={`t-press flex min-h-11 items-center gap-1 rounded-xl px-3 text-[13px] font-medium ${done && gone ? 'bg-rose-500 text-white' : 'text-neutral-500 hover:bg-ink/[0.05]'}`}
                  >
                    <X size={14} weight='bold' />
                    {optionLabel(props.field, missing)}
                  </button>
                )}
                <button
                  type='button'
                  aria-pressed={done && !gone}
                  aria-label={`${record.title}: ${t('It’s here')}`}
                  disabled={busy !== null}
                  onClick={() => mark(record, false)}
                  className={`t-press flex min-h-11 items-center gap-1 rounded-xl px-3 text-[13px] font-medium ${done && !gone ? 'bg-emerald-500 text-white' : 'border border-ink/[0.1] text-neutral-800 hover:bg-ink/[0.03]'}`}
                >
                  <Check size={14} weight='bold' />
                  {t('It’s here')}
                </button>
              </motion.li>
            )
          })}
        </AnimatePresence>
      </ul>
    </div>
  )
}

/* ---- Budget and actual ---- */

type Line = { item: string; budget: number; actual: number; records: SpaceRecord[] }
const numberOf = (record: SpaceRecord, id: string) => (typeof record.values[id] === 'number' ? (record.values[id] as number) : 0)

/** The budget's periods, newest first, and one period's items, the furthest over first. */
export function budgetOf(state: BoxState, picked?: string) {
  const records = state.records.filter((record) => record.state === 'active')
  const key = (record: SpaceRecord) => periodKey(record.values.period) ?? textOf(record, 'period')
  const periods = [...new Set(records.map(key))].sort((a, b) => b.localeCompare(a))
  const period = picked !== undefined && periods.includes(picked) ? picked : periods[0]
  const lines = new Map<string, Line>()
  for (const record of records.filter((item) => key(item) === period)) {
    const line = lines.get(record.title) ?? { item: record.title, budget: 0, actual: 0, records: [] }
    line.budget += numberOf(record, 'budget')
    line.actual += numberOf(record, 'actual')
    line.records.push(record)
    lines.set(record.title, line)
  }
  const list = [...lines.values()].sort((a, b) => b.actual - b.budget - (a.actual - a.budget) || b.budget - a.budget)
  return { periods, period, lines: list, budget: list.reduce((sum, line) => sum + line.budget, 0), actual: list.reduce((sum, line) => sum + line.actual, 0) }
}

export function BudgetVisual(props: VisualProps & { onRecord: (id: string) => void; onRecords: () => void }) {
  const { t, i18n } = useTranslation()
  const [picked, setPicked] = useState<string>()
  const { periods, period, lines, budget, actual } = budgetOf(props.state, picked)
  const money = moneyIn(props.state.definition.records?.fields.find((field) => field.id === 'budget'))
  if (lines.length === 0) return <Quiet onClick={props.onRecords}>{t('No budget lines yet.')}</Quiet>
  const largest = Math.max(1, ...lines.map((line) => Math.max(line.budget, line.actual)))
  const bar = (spent: number, planned: number, scale: number, height: string): ReactNode => (
    <span className={`relative block overflow-hidden rounded-full bg-transparent ${height}`} aria-hidden>
      <span className='absolute inset-y-0 left-0 rounded-full bg-ink/[0.08]' style={{ width: `${(planned / scale) * 100}%` }} />
      <span className={`box-bar absolute inset-y-0 left-0 ${spent > planned ? 'rounded-l-full' : 'rounded-full'} bg-[#0a7cff]`} style={{ width: `${(Math.min(spent, planned) / scale) * 100}%` }} />
      {spent > planned && <span className='box-bar absolute inset-y-0 rounded-r-full bg-rose-500' style={{ left: `${(planned / scale) * 100}%`, width: `${((spent - planned) / scale) * 100}%` }} />}
    </span>
  )
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-5'>
      {periods.length > 1 && (
        <div className='flex flex-wrap gap-1.5'>
          {periods.slice(0, 6).map((value) => (
            <button key={value} type='button' aria-pressed={value === period} onClick={() => setPicked(value)} className={`t-press min-h-8 rounded-full px-3 text-[13px] ${value === period ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}>
              {value ? monthWords(value, i18n.language) : t('No date yet')}
            </button>
          ))}
        </div>
      )}
      <div>
        <p className='flex flex-wrap items-baseline gap-x-2'>
          <span className='text-[26px] leading-tight font-semibold tracking-[-0.02em] text-neutral-950 md:text-[32px]'>
            <SubtleNumber value={actual} format={money} />
          </span>
          <span className='text-[13px] text-neutral-500 tabular-nums'>{t('of {{amount}} budgeted', { amount: money(budget) })}</span>
        </p>
        <span className='mt-3 block'>{bar(actual, budget, Math.max(actual, budget, 1), 'h-3.5')}</span>
      </div>
      <ul className='-mx-2 grid grid-cols-[minmax(0,1fr)]'>
        {lines.slice(0, 10).map((line) => {
          const over = line.actual - line.budget
          return (
            <li key={line.item}>
              <button
                type='button'
                onClick={() => (line.records.length === 1 ? props.onRecord(line.records[0]!.id) : props.onRecords())}
                className='t-hover grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-xl px-2 py-2.5 text-left md:grid-cols-[11rem_minmax(0,1fr)_9rem] [@media(hover:hover)]:hover:bg-ink/[0.03]'
              >
                <span className='truncate text-[14px] font-medium text-neutral-900'>
                  <TranslatedText text={line.item} />
                </span>
                <span className='max-md:col-span-2 max-md:row-start-2'>{bar(line.actual, line.budget, largest, 'h-2')}</span>
                <span className={`text-right text-[13px] tabular-nums ${over > 0 ? 'font-medium text-rose-600' : 'text-neutral-500'}`}>{over > 0 ? `+${money(over)}` : t('{{amount}} left', { amount: money(-over) })}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {lines.length > 10 && <Quiet onClick={props.onRecords}>{t('{{count}} more', { count: lines.length - 10 })}</Quiet>}
    </div>
  )
}
