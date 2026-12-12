import { CircleNotch, Copy, MagnifyingGlass, Question, Sparkle, Timer, X } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, spaceApi } from '../api'
import type { BoxDefinition, BoxState, BoxTask, Me, SpaceDetail, SpacePerson } from '../api'
import { formatAmount, formatDay, formatTime } from '../format'
import { useTranslatedMap } from '../translation'
import {
  Calendar,
  DAY,
  isFinal,
  labelsOf,
  localized,
  ManagerQueue,
  message,
  select,
  SPACE_CHANGED,
  stageLabel,
  Stats,
  SupersedeQueue,
  TaskDetail,
  vnDay,
} from './box'
import { Avatar } from './avatar'
import { Composer } from './composer'
import { daysUntil } from './file-kinds'
import { RecordGallery, RecordSheet, SetupSteps, Upcoming } from './records'
import { Sheet } from './sheet'
import { reduced, TrackerRow } from './tracker-row'
import type { SpaceSectionId } from './space'
import { TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

/**
 * A Space's Box as one page: what needs you, the numbers that matter, the
 * pipeline, every task, and each view the Box declares, laid out together
 * instead of behind tabs. The Space's results, folder, people, and goal sit
 * at the end, and a new task starts from the composer at the bottom.
 */

/** A number that counts to its value, so a change reads as a change. */
function useCountUp(value: number): number {
  const [shown, setShown] = useState(() => (reduced() ? value : 0))
  const from = useRef(shown)
  useEffect(() => {
    if (reduced()) return setShown(value)
    const start = performance.now()
    const begin = from.current
    let frame = 0
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / 700)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = begin + (value - begin) * eased
      from.current = next
      setShown(next)
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return Math.round(shown)
}

/** Eight weeks as a line, newest on the right. */
function Spark(props: { values: number[]; tone: string }) {
  const max = Math.max(1, ...props.values)
  const width = 96
  const height = 28
  const step = width / (props.values.length - 1)
  const points = props.values.map((value, index) => [index * step, height - 2 - (value / max) * (height - 4)] as const)
  const line = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className='overflow-visible'>
      <path d={`${line} L${width},${height} L0,${height} Z`} className={`box-spark-area ${props.tone}`} />
      <path d={line} pathLength={1} className={`box-spark-line ${props.tone}`} />
      <circle cx={points.at(-1)![0]} cy={points.at(-1)![1]} r={2.5} className={`box-spark-dot ${props.tone}`} />
    </svg>
  )
}

/** Counts per week for the last eight weeks. */
function weekly(times: number[]): number[] {
  const now = Date.now()
  const weeks = Array.from({ length: 8 }, () => 0)
  for (const time of times) {
    const back = Math.floor((now - time) / (7 * DAY))
    if (back >= 0 && back < 8) weeks[7 - back]! += 1
  }
  return weeks
}

/** A block of the page that rises into place once, after the ones above it. */
function Reveal(props: { index: number; className?: string; children: ReactNode }) {
  return (
    <div className={`box-reveal ${props.className ?? ''}`} style={{ '--i': props.index } as CSSProperties}>
      {props.children}
    </div>
  )
}

function Panel(props: { title: string; meta?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)] ${props.className ?? ''}`}>
      <header className='flex items-baseline gap-3 px-5 pt-4 pb-3'>
        <h2 className='text-[13px] font-semibold tracking-[-0.005em] text-neutral-900'>{props.title}</h2>
        {props.meta && <span className='text-[12px] text-neutral-400 tabular-nums'>{props.meta}</span>}
        <span className='flex-1' />
        {props.action}
      </header>
      {props.children}
    </section>
  )
}

function Kpi(props: { label: string; value: number; hint?: string; tone: string; dot: string; spark?: number[]; active: boolean; onClick: () => void }) {
  const shown = useCountUp(props.value)
  return (
    <button
      type='button'
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`group relative flex min-h-[124px] flex-col rounded-[20px] border bg-surface p-5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow,transform] duration-200 ease-out active:scale-[0.985] ${props.active ? 'border-neutral-900 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.25)]' : 'border-ink/[0.06] [@media(hover:hover)]:hover:shadow-[0_8px_24px_-14px_rgba(0,0,0,0.18)]'}`}
    >
      <span className='flex items-center gap-2 text-[12px] font-medium text-neutral-500'>
        <span className={`size-1.5 rounded-full ${props.dot}`} />
        {props.label}
      </span>
      <span className='mt-auto flex items-end justify-between gap-3 pt-4'>
        <span className={`text-[34px] leading-none font-semibold tracking-[-0.03em] tabular-nums ${props.value > 0 ? 'text-neutral-950' : 'text-neutral-300'}`}>{shown}</span>
        {props.spark && <Spark values={props.spark} tone={props.tone} />}
      </span>
      <span className='mt-2 truncate text-[12px] text-neutral-400'>{props.hint || '\u00a0'}</span>
    </button>
  )
}

/** The stages left to right with their share of open work; a stage filters the task list. */
function Pipeline(props: { definition: BoxDefinition; tasks: BoxTask[]; amount?: { id: string; label: string }; selected: string | null; onSelect: (stage: string | null) => void }) {
  const { t } = useTranslation()
  const count = (stage: string) => props.tasks.filter((task) => task.stage === stage).length
  const open = props.definition.stages.filter((stage) => !stage.final)
  const openTotal = open.reduce((sum, stage) => sum + count(stage.id), 0)
  const done = props.definition.stages.find((stage) => stage.final)
  return (
    <div className='px-5 pb-5'>
      <div className='flex h-2 gap-[3px] overflow-hidden rounded-full bg-neutral-100' aria-hidden>
        {openTotal > 0 &&
          open.map((stage, index) => (
            <span
              key={stage.id}
              className='box-bar h-full rounded-full'
              style={{ flexGrow: count(stage.id), background: `color-mix(in oklab, #0a7cff ${100 - index * (60 / Math.max(1, open.length - 1))}%, white)` }}
            />
          ))}
      </div>
      <ol className='mt-4 grid snap-x auto-cols-[minmax(132px,1fr)] grid-flow-col gap-2 overflow-x-auto overscroll-x-contain pb-1 max-md:[mask-image:linear-gradient(to_right,black_82%,transparent)]'>
        {props.definition.stages.map((stage, index) => {
          const inStage = props.tasks.filter((task) => task.stage === stage.id)
          const sum = props.amount ? inStage.reduce((total, task) => total + (Number(task.fields[props.amount!.id]) || 0), 0) : 0
          const active = props.selected === stage.id
          const tone = stage.final ? (stage.id === done?.id ? 'bg-emerald-500' : 'bg-neutral-300') : undefined
          return (
            <li key={stage.id} className='snap-start'>
              <button
                type='button'
                aria-pressed={active}
                onClick={() => props.onSelect(active ? null : stage.id)}
                className={`flex h-full w-full flex-col rounded-2xl px-3.5 py-3 text-left transition-[background-color,box-shadow] duration-200 ease-out active:scale-[0.98] ${active ? 'bg-neutral-900 text-surface' : 'bg-neutral-50 [@media(hover:hover)]:hover:bg-neutral-100'}`}
              >
                <span className={`flex items-center gap-1.5 text-[12px] font-medium ${active ? 'text-surface/70' : 'text-neutral-500'}`}>
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${tone ?? ''}`}
                    style={tone ? undefined : { background: `color-mix(in oklab, #0a7cff ${100 - index * (60 / Math.max(1, open.length - 1))}%, white)` }}
                  />
                  <span className='truncate'>{t(stage.label)}</span>
                </span>
                <span className='mt-2 text-[22px] leading-none font-semibold tracking-[-0.02em] tabular-nums'>
                  <span key={inStage.length} className='box-tick'>{inStage.length}</span>
                </span>
                {props.amount && (
                  <span className={`mt-1.5 truncate text-[12px] tabular-nums ${sum > 0 ? '' : 'invisible'} ${active ? 'text-surface/60' : 'text-neutral-400'}`} aria-hidden={sum === 0}>{formatAmount(sum)}</span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function StagePill(props: { definition: BoxDefinition; stage: string }) {
  const { t } = useTranslation()
  const stage = props.definition.stages.find((item) => item.id === props.stage)
  const done = props.definition.stages.find((item) => item.final)
  const tone =
    props.stage === 'draft'
      ? 'bg-violet-50 text-violet-700'
      : stage?.final
        ? stage.id === done?.id
          ? 'bg-emerald-50 text-emerald-700'
          : 'bg-neutral-100 text-neutral-500'
        : 'bg-[#0a7cff]/[0.08] text-[#0a6be0]'
  return <span className={`inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-[12px] font-medium ${tone}`}>{t(stageLabel(props.definition, props.stage))}</span>
}

type Lens = { id: string; label: string; pick: (tasks: BoxTask[]) => BoxTask[] }

/**
 * Whether the reader can move the task forward: an action to an open stage or to the
 * stage that means done. Cancelling or rejecting is open to many and waits on nobody.
 */
function yourTurn(definition: BoxDefinition, task: BoxTask): boolean {
  if (isFinal(definition, task.stage)) return false
  const done = definition.stages.find((stage) => stage.final)?.id
  return task.actions.some((offered) => {
    const action = definition.actions.find((item) => item.id === offered.id)
    return action !== undefined && (action.to === done || !isFinal(definition, action.to))
  })
}

/** The field worth summing: the one a stats view sums, else one named like an amount, else the first number. */
function amountOf(definition: BoxDefinition): { id: string; label: string } | undefined {
  const numbers = definition.fields.filter((field) => field.type === 'number')
  const summed = definition.views.find((view) => view.type === 'stats' && view.field)?.field
  const field =
    numbers.find((item) => item.id === summed) ??
    numbers.find((item) => /amount|value|price|cost|total|salary|budget|tien|gia/i.test(item.id)) ??
    numbers[0]
  return field ? { id: field.id, label: field.label } : undefined
}

/** Every task, through one lens at a time: all, a view the Box declares, or a stage from the pipeline. */
function TaskTable(props: {
  state: BoxState
  me: Me
  statuses: Map<string, { running: boolean; waiting: boolean }>
  amount?: { id: string; label: string }
  lenses: Lens[]
  lens: string
  onLens: (id: string) => void
  stage: string | null
  onStage: (stage: string | null) => void
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const { definition } = props.state
  const all = props.state.tasks.filter((task) => task.stage !== 'draft')
  let tasks = (props.lenses.find((lens) => lens.id === props.lens) ?? props.lenses[0]!).pick(all)
  if (props.stage) tasks = tasks.filter((task) => task.stage === props.stage)
  const words = query.trim().toLowerCase()
  if (words) tasks = tasks.filter((task) => `#${task.number} ${task.title} ${task.requester_name} ${task.assignee_name ?? ''}`.toLowerCase().includes(words))
  // Open work first, the most urgent on top; finished work after, newest first.
  tasks = [...tasks].sort((a, b) => {
    const aDone = isFinal(definition, a.stage)
    const bDone = isFinal(definition, b.stage)
    if (aDone !== bDone) return aDone ? 1 : -1
    if (!aDone && (a.due_at ?? Infinity) !== (b.due_at ?? Infinity)) return (a.due_at ?? Infinity) - (b.due_at ?? Infinity)
    return b.updated_at - a.updated_at
  })
  return (
    <Panel
      title={t('All tasks')}
      meta={tasks.length}
      action={
        <label className='flex h-8 items-center gap-1.5 rounded-full bg-neutral-100 px-3 text-neutral-500 focus-within:bg-surface focus-within:ring-1 focus-within:ring-ink/10'>
          <MagnifyingGlass size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Search tasks')}
            className='w-28 bg-transparent text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 md:w-40'
          />
        </label>
      }
    >
      <div className='flex gap-1.5 overflow-x-auto px-5 pb-3'>
        {props.lenses.map((lens) => (
          <button
            key={lens.id}
            type='button'
            aria-pressed={props.lens === lens.id}
            onClick={() => props.onLens(lens.id)}
            className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-150 ${props.lens === lens.id ? 'bg-neutral-900 text-surface' : 'bg-neutral-100 text-neutral-600 [@media(hover:hover)]:hover:bg-neutral-200'}`}
          >
            {t(lens.label)}
          </button>
        ))}
        {props.stage && (
          <button
            type='button'
            onClick={() => props.onStage(null)}
            className='flex shrink-0 items-center gap-1 rounded-full bg-[#0a7cff]/[0.08] px-3 py-1 text-[12px] font-medium text-[#0a6be0]'
          >
            {t(stageLabel(definition, props.stage))}
            <X size={11} weight='bold' />
          </button>
        )}
      </div>
      <div className='hidden grid-cols-[minmax(0,1fr)_104px_104px_112px_80px] gap-x-4 border-t border-ink/[0.05] px-5 py-2 text-[11px] font-medium tracking-[0.06em] text-neutral-400 uppercase md:[&:has(+ul:not(:empty))]:grid'>
        <span className='pl-[42px]'>{t('Task')}</span>
        <span>{t('Stage')}</span>
        <span>{t('Assignee')}</span>
        <span className='text-right'>{props.amount ? props.amount.label : ''}</span>
        <span className='text-right'>{t('Due')}</span>
      </div>
      <ul className='peer border-t border-ink/[0.05] empty:hidden'>
        <AnimatePresence>
          {tasks.map((task) => {
            const status = props.statuses.get(task.thread_id)
            const value = props.amount ? task.fields[props.amount.id] : undefined
            return (
              <TrackerRow key={task.thread_id} className='border-b border-ink/[0.04] last:border-b-0'>
                <button
                  type='button'
                  onClick={() => props.onOpen(task.thread_id)}
                  className='grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3 text-left transition-colors duration-150 md:grid-cols-[minmax(0,1fr)_104px_104px_112px_80px] [@media(hover:hover)]:hover:bg-neutral-50'
                >
                  <span className='flex min-w-0 items-center gap-2.5'>
                    <span className='w-8 shrink-0 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>
                    <span className='min-w-0 flex-1'>
                      <span className='flex items-center gap-1.5'>
                        <span className={`truncate text-[14px] ${isFinal(definition, task.stage) ? 'text-neutral-500' : 'font-medium text-neutral-900'}`}>
                          {task.title || t('Untitled task')}
                        </span>
                        {status?.running && <CircleNotch size={14} className='shrink-0 animate-spin text-[#0a7cff]' aria-label={t('Running')} />}
                        {status?.waiting && <Question size={14} weight='fill' className='shrink-0 text-amber-500' aria-label={t('Needs an answer')} />}
                        {task.suggestion && <Sparkle size={14} weight='fill' className='shrink-0 text-violet-500' aria-label={t('Ebox suggests a change')} />}
                        {task.duplicate && !task.duplicate.merged && <Copy size={14} className='shrink-0 text-amber-500' aria-label={t('Possible duplicate')} />}
                        {task.sla_due && daysUntil(task.sla_due) < 0 && !isFinal(definition, task.stage) && (
                          <Timer size={14} className='shrink-0 text-rose-500' aria-label={t('Stage is late')} />
                        )}
                      </span>
                      <span className='flex min-w-0 items-center gap-1.5 text-[12px] text-neutral-400'>
                        <span className='truncate'>{task.requester_name}</span>
                        {task.record && <span className='truncate text-[#0a6be0]'>· {task.record.title}</span>}
                        {task.actions.some((action) => action.missing.length > 0) && !isFinal(definition, task.stage) && (
                          <span className='shrink-0 rounded-full bg-amber-50 px-1.5 text-[11px] text-amber-700'>
                            {t('Needs {{fields}}', { fields: [...new Set(task.actions.flatMap((action) => action.missing))].slice(0, 2).join(', ') })}
                          </span>
                        )}
                        {yourTurn(definition, task) && (
                          <span className='shrink-0 rounded-full bg-amber-50 px-1.5 text-[11px] font-medium text-amber-700'>{t('Your turn')}</span>
                        )}
                      </span>
                    </span>
                  </span>
                  <span className='justify-self-end md:justify-self-start'>
                    <StagePill definition={definition} stage={task.stage} />
                  </span>
                  <span className='hidden min-w-0 items-center gap-2 md:flex'>
                    {task.assignee_id ? (
                      <>
                        <Avatar id={task.assignee_id} name={task.assignee_name ?? ''} />
                        <span className='truncate text-[13px] text-neutral-600'>{task.assignee_name}</span>
                      </>
                    ) : (
                      <span className='text-[13px] text-neutral-300'>—</span>
                    )}
                  </span>
                  <span className='hidden text-right text-[13px] text-neutral-700 tabular-nums md:block'>
                    {typeof value === 'number' ? formatAmount(value) : <span className='text-neutral-300'>—</span>}
                  </span>
                  <span className={`col-span-2 pl-[42px] text-[12px] tabular-nums md:col-span-1 md:pl-0 md:text-right md:text-[13px] ${task.overdue ? 'font-medium text-rose-600' : 'text-neutral-500'}`}>
                    {task.due_date ? formatDay(task.due_date) : <span className='hidden text-neutral-300 md:inline'>—</span>}
                  </span>
                </button>
              </TrackerRow>
            )
          })}
        </AnimatePresence>
      </ul>
      <p className='hidden px-5 pt-2 pb-8 text-center text-[13px] text-neutral-400 peer-empty:block'>{t('Nothing here.')}</p>
    </Panel>
  )
}

/** What falls due next, day by day; overdue work leads. */
function Deadlines(props: { state: BoxState; days: number; title: string; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const until = Date.now() + props.days * DAY
  const due = props.state.tasks
    .filter((task) => task.stage !== 'draft' && task.due_at !== null && task.due_at < until && !isFinal(props.state.definition, task.stage))
    .sort((a, b) => a.due_at! - b.due_at!)
  const byDay = new Map<string, BoxTask[]>()
  for (const task of due) byDay.set(task.due_date!, [...(byDay.get(task.due_date!) ?? []), task])
  const today = vnDay(Date.now())
  return (
    <Panel title={t(props.title)} meta={due.length}>
      <ol className='peer grid gap-1 px-3 pb-4 empty:hidden'>
        <AnimatePresence>
          {[...byDay.entries()].map(([day, tasks]) => {
            const [year, month, date] = day.split('-').map(Number) as [number, number, number]
            const when = new Date(Date.UTC(year, month - 1, date))
            const late = day < today
            return (
              <TrackerRow key={day} className='flex gap-3 rounded-2xl px-2 py-2'>
                <span className={`flex w-11 shrink-0 flex-col items-center rounded-xl py-1.5 ${late ? 'bg-rose-50 text-rose-600' : day === today ? 'bg-neutral-900 text-surface' : 'bg-neutral-50 text-neutral-700'}`}>
                  <span className='text-[10px] font-medium uppercase opacity-70'>{when.toLocaleDateString(i18n.language, { month: 'short', timeZone: 'UTC' })}</span>
                  <span className='text-[17px] leading-tight font-semibold tabular-nums'>{date}</span>
                </span>
                <ul className='min-w-0 flex-1'>
                  <AnimatePresence>
                    {tasks.map((task) => (
                      <TrackerRow key={task.thread_id}>
                        <button
                          type='button'
                          onClick={() => props.onOpen(task.thread_id)}
                          className='block w-full truncate rounded-lg px-1.5 py-1 text-left text-[13px] text-neutral-800 transition-colors duration-150 [@media(hover:hover)]:hover:bg-neutral-50'
                        >
                          <span className='mr-1.5 text-neutral-400 tabular-nums'>#{task.number}</span>
                          {task.title}
                        </button>
                      </TrackerRow>
                    ))}
                  </AnimatePresence>
                </ul>
              </TrackerRow>
            )
          })}
        </AnimatePresence>
      </ol>
      <p className='hidden px-5 pb-6 text-[13px] text-neutral-400 peer-empty:block'>{t('Nothing due.')}</p>
    </Panel>
  )
}

/** The stages as columns of cards, scrolled sideways on a small screen. */
function Board(props: { state: BoxState; title: string; me: Me; onOpen: (id: string) => void; amount?: { id: string; label: string } }) {
  const { t } = useTranslation()
  const { definition } = props.state
  const tasks = props.state.tasks.filter((task) => task.stage !== 'draft')
  return (
    <Panel title={t(props.title)}>
      <div
        className='grid snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto overscroll-x-contain px-5 pb-5 max-md:[mask-image:linear-gradient(to_right,black_85%,transparent)]'
        style={{ gridTemplateColumns: `repeat(${definition.stages.length}, minmax(168px, 1fr))` }}
      >
        {definition.stages.map((stage) => {
          const inStage = tasks.filter((task) => task.stage === stage.id)
          return (
            <section key={stage.id} className='flex min-h-32 min-w-0 snap-start flex-col rounded-2xl bg-neutral-50 p-2'>
              <h3 className='flex items-center gap-2 px-1.5 pt-1 pb-2 text-[12px] font-medium text-neutral-500'>
                <span className='truncate'>{t(stage.label)}</span>
                <span className='text-neutral-400 tabular-nums'>{inStage.length}</span>
              </h3>
              <ul className='grid gap-1.5'>
                <AnimatePresence>
                  {inStage.slice(0, 12).map((task) => {
                    const value = props.amount ? task.fields[props.amount.id] : undefined
                    return (
                      <TrackerRow key={task.thread_id}>
                        <button
                          type='button'
                          onClick={() => props.onOpen(task.thread_id)}
                          className='w-full rounded-xl border border-ink/[0.05] bg-surface p-3 text-left shadow-[0_1px_1px_rgba(0,0,0,0.03)] transition-[box-shadow,transform] duration-200 ease-out active:scale-[0.98] [@media(hover:hover)]:hover:shadow-[0_6px_16px_-10px_rgba(0,0,0,0.25)]'
                        >
                          <span className='line-clamp-2 text-[13px] font-medium text-neutral-900'>{task.title || t('Untitled task')}</span>
                          <span className='mt-2 flex items-center gap-2 text-[12px] text-neutral-500'>
                            <span className='tabular-nums'>#{task.number}</span>
                            {typeof value === 'number' && <span className='tabular-nums'>{formatAmount(value)}</span>}
                            <span className='flex-1' />
                            {task.due_date && <span className={`tabular-nums ${task.overdue ? 'text-rose-600' : ''}`}>{formatDay(task.due_date)}</span>}
                            {task.assignee_id && <Avatar id={task.assignee_id} name={task.assignee_name ?? ''} />}
                          </span>
                        </button>
                      </TrackerRow>
                    )
                  })}
                </AnimatePresence>
                {inStage.length > 12 && <li className='px-2 py-1 text-[12px] text-neutral-400'>{t('{{count}} more', { count: inStage.length - 12 })}</li>}
              </ul>
            </section>
          )
        })}
      </div>
    </Panel>
  )
}

/** A task's Box card over the page: from the right on a computer, from the bottom on a phone. */
function TaskSheet(props: { state: BoxState; spaceId: string; me: Me; threadId: string; onClose: () => void; onOpenThread: (id: string) => void; onChanged: () => void }) {
  const task = props.state.tasks.find((item) => item.thread_id === props.threadId)
  if (!task) return null
  return (
    <Sheet label={task.title} onClose={props.onClose}>
      <TaskDetail
        key={task.thread_id}
        spaceId={props.spaceId}
        threadId={task.thread_id}
        definition={props.state.definition}
        stamp={`${task.version}:${task.updated_at}:${task.title}`}
        manager={props.state.role === 'manager'}
        viewer={props.state.role === 'viewer'}
        me={props.me}
        onBack={props.onClose}
        onOpenThread={props.onOpenThread}
        onChanged={props.onChanged}
      />
    </Sheet>
  )
}

export function BoxPage(props: {
  me: Me
  spaceId: string
  model: { value: string; options: string[]; onChange: (value: string) => void }
  onOpenThread: (id: string) => void
  /** The Space's results, folder, people, and goal, shown at the end of the page. */
  sections: (section: SpaceSectionId) => ReactNode
}) {
  const { t } = useTranslation()
  const [raw, setRaw] = useState<BoxState | null>(null)
  const [space, setSpace] = useState<SpaceDetail | null>(null)
  const [people, setPeople] = useState<SpacePerson[]>([])
  const [failed, setFailed] = useState('')
  // The composer floats over the page and grows with its text and attachments; the page ends below it.
  const [composerEl, composerRef] = useState<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(160)
  useEffect(() => {
    if (!composerEl) return
    const observer = new ResizeObserver(() => setComposerHeight(composerEl.offsetHeight))
    observer.observe(composerEl)
    return () => observer.disconnect()
  }, [composerEl])
  const [synced, setSynced] = useState(0)
  const [lens, setLens] = useState('all')
  const [stage, setStage] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [record, setRecord] = useState<string | null>(null)
  const tr = useTranslatedMap(raw ? labelsOf(raw) : [])
  const state = raw ? localized(raw, tr) : null

  const load = useCallback(() => {
    Promise.all([boxApi.get(props.spaceId), spaceApi.get(props.spaceId)]).then(
      ([box, detail]) => {
        setRaw(box)
        setSpace(detail)
        setFailed('')
        setSynced(Date.now())
      },
      (error: unknown) => setFailed(message(error))
    )
  }, [props.spaceId])
  useEffect(load, [load])
  useEffect(() => {
    spaceApi.people(props.spaceId).then(setPeople, () => setPeople([]))
  }, [props.spaceId])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // A standing page: other people and Ebox change it while it is open.
  useEffect(() => {
    const timer = setInterval(load, 15_000)
    return () => clearInterval(timer)
  }, [load])

  const statuses = useMemo(
    () => new Map((space?.threads ?? []).map((thread) => [thread.id, { running: thread.status === 'running', waiting: thread.waiting.length > 0 }])),
    [space]
  )
  const close = useCallback(() => setSelected(null), [])

  const start = async (text: string, attachments: string[], mentions: number[]) => {
    if (!props.model.value) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    try {
      const created = await spaceApi.startTask(props.spaceId, text, attachments, props.model.value, mentions)
      props.onOpenThread(created.id)
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: t(message(error)) })
      return false
    }
  }

  if (failed && !state) return <p className='px-6 pt-6 text-[13px] text-rose-600'>{t(failed)}</p>
  if (!state || !space) {
    return (
      <div className='mx-auto grid w-full max-w-6xl gap-4 px-4 pt-6 md:px-8' aria-busy>
        <div className='h-10 w-64 animate-pulse rounded-xl bg-ink/[0.04]' />
        <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className='h-[124px] animate-pulse rounded-[20px] bg-ink/[0.04]' />
          ))}
        </div>
        <div className='h-64 animate-pulse rounded-[20px] bg-ink/[0.04]' />
      </div>
    )
  }

  const { definition } = state
  const now = Date.now()
  const tasks = state.tasks.filter((task) => task.stage !== 'draft')
  const open = tasks.filter((task) => !isFinal(definition, task.stage))
  const doneStage = definition.stages.find((item) => item.final)?.id
  const month = vnDay(now).slice(0, 7)
  const amount = amountOf(definition)
  const openAmount = amount ? open.reduce((sum, task) => sum + (Number(task.fields[amount.id]) || 0), 0) : 0
  const drafts = state.tasks.filter((task) => task.stage === 'draft')
  const yours = open.filter((task) => yourTurn(definition, task))
  const manager = state.role === 'manager'

  // The Box's own list and due views become lenses on the one task list.
  const lenses: Lens[] = [
    { id: 'all', label: 'All', pick: (list) => list },
    { id: 'open', label: 'In progress', pick: (list) => list.filter((task) => !isFinal(definition, task.stage)) },
    ...definition.views
      .filter((view) => view.type === 'list' || view.type === 'due')
      .map((view) => ({ id: view.id, label: view.title, pick: () => select(view, state, props.me) })),
    { id: 'overdue', label: 'Overdue', pick: (list) => list.filter((task) => task.overdue) },
    { id: 'yours', label: 'Your turn', pick: (list) => list.filter((task) => yourTurn(definition, task)) },
  ]
  const focusLens = (id: string) => {
    setLens(id)
    setStage(null)
    document.getElementById('box-tasks')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })
  }

  const dueSoon = open.filter((task) => task.due_at !== null && !task.overdue && task.due_at < now + 7 * DAY)
  const overdue = open.filter((task) => task.overdue)
  const intake = weekly(tasks.map((task) => task.created_at))
  const kpis = [
    { id: 'open', label: t('In progress'), value: open.length, tone: 'text-[#0a7cff]', dot: 'bg-[#0a7cff]', spark: intake, hint: t('{{count}} new this week', { count: intake[7] }) },
    { id: 'overdue', label: t('Overdue'), value: overdue.length, tone: 'text-rose-500', dot: 'bg-rose-500', hint: overdue[0]?.due_date ? t('Oldest {{date}}', { date: formatDay(overdue.reduce((a, b) => (a.due_at! < b.due_at! ? a : b)).due_date!) }) : t('All on time') },
    { id: 'week', label: t('Due this week'), value: dueSoon.length, tone: 'text-amber-500', dot: 'bg-amber-500', hint: dueSoon[0]?.due_date ? t('Next {{date}}', { date: formatDay([...dueSoon].sort((a, b) => a.due_at! - b.due_at!)[0]!.due_date!) }) : undefined },
    {
      id: 'done',
      label: t('Done this month'),
      value: tasks.filter((task) => task.stage === doneStage && vnDay(task.updated_at).slice(0, 7) === month).length,
      tone: 'text-emerald-500',
      dot: 'bg-emerald-500',
      spark: weekly(tasks.filter((task) => task.stage === doneStage).map((task) => task.updated_at)),
    },
  ]
  const kpiLens: Record<string, string> = { open: 'open', overdue: 'overdue', week: definition.views.find((view) => view.type === 'due')?.id ?? 'open', done: 'all' }

  // The folder closes the page with every file and its summary, so a files view is not repeated above it.
  const extraViews = definition.views.filter((view) => view.type === 'board' || view.type === 'calendar' || view.type === 'stats')
  const dueView = definition.views.find((view) => view.type === 'due')
  let index = 0
  const next = () => index++

  return (
    <div className='relative flex min-h-0 flex-1 flex-col'>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <div className='mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 md:gap-5 md:px-8' style={{ paddingBottom: composerHeight + 24 }}>
          <Reveal index={next()}>
            <header className='flex flex-wrap items-end gap-x-6 gap-y-3 pt-2 pb-1'>
              <div className='min-w-0 flex-[1_1_20rem]'>
                <p className='flex items-center gap-2 text-[12px] font-medium text-neutral-500'>
                  <span className='uppercase tracking-[0.08em]'>{t(definition.title)}</span>
                  <span className='text-neutral-300'>·</span>
                  <span>{state.version === 0 ? t('Default Box') : t('Version {{version}}', { version: state.version })}</span>
                </p>
                <h1 className='mt-1 text-[28px] leading-tight font-semibold tracking-[-0.025em] text-neutral-950 md:text-[32px]'>
                  <TranslatedText text={space.name} />
                </h1>
                {space.goal && (
                  <p className='mt-1.5 line-clamp-2 max-w-2xl text-[14px] text-neutral-500'>
                    <TranslatedText text={space.goal.split('\n')[0]!} />
                  </p>
                )}
              </div>
              <div className='flex items-center gap-4'>
                {amount && openAmount > 0 && (
                  <div className='md:text-right'>
                    <p className='text-[12px] text-neutral-500'>{t('{{field}} in progress', { field: amount.label })}</p>
                    <p className='text-[20px] font-semibold tracking-[-0.02em] text-neutral-950 tabular-nums'>{formatAmount(openAmount)}</p>
                  </div>
                )}
                <div className='flex -space-x-1.5'>
                  {people.slice(0, 5).map((person) => (
                    <Avatar key={person.user_id} id={person.user_id} name={person.name} />
                  ))}
                  {people.length > 5 && <span className='flex size-6 items-center justify-center rounded-full bg-neutral-100 text-[10px] font-semibold text-neutral-500 ring-2 ring-surface'>+{people.length - 5}</span>}
                </div>
                <span className='flex items-center gap-1.5 text-[12px] text-neutral-400' title={formatTime(synced)}>
                  <span className='box-live size-1.5 rounded-full bg-emerald-500' />
                  {t('Live')}
                </span>
              </div>
            </header>
          </Reveal>

          {state.setup && (
            <Reveal index={next()}>
              <SetupSteps
                state={state}
                onAddFiles={() => document.getElementById('space-files')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' })}
                onPeople={() => document.getElementById('space-people')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' })}
              />
            </Reveal>
          )}

          <AnimatePresence>
            {(yours.length > 0 || drafts.length > 0 || state.supersessions.length > 0 || (manager && (state.draft || state.knowledge.length > 0))) && (
              <TrackerRow as='div' key='queue' index={next()}>
                <Panel title={t('Needs you')} meta={yours.length + drafts.length + state.supersessions.length + (manager ? (state.draft ? 1 : 0) + state.knowledge.length : 0)}>
                  <div className='grid gap-3 px-5 pb-5'>
                    {manager && <ManagerQueue spaceId={props.spaceId} state={state} onChanged={load} />}
                    <SupersedeQueue spaceId={props.spaceId} state={state} onChanged={load} />
                    <ul className='grid gap-2 empty:hidden sm:grid-cols-2 lg:grid-cols-3'>
                      <AnimatePresence>
                        {[...drafts, ...yours].map((task) => (
                          <TrackerRow key={task.thread_id}>
                            <button
                              type='button'
                              onClick={() => setSelected(task.thread_id)}
                              className='flex h-full w-full flex-col gap-2 rounded-2xl border border-ink/[0.06] bg-neutral-50/60 p-3.5 text-left transition-[background-color,transform] duration-200 ease-out active:scale-[0.98] [@media(hover:hover)]:hover:bg-neutral-50'
                            >
                              <span className='flex items-center gap-2'>
                                <StagePill definition={definition} stage={task.stage} />
                                <span className='text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>
                                {task.due_date && (
                                  <span className={`ml-auto text-[12px] tabular-nums ${task.overdue ? 'text-rose-600' : 'text-neutral-400'}`}>{formatDay(task.due_date)}</span>
                                )}
                              </span>
                              <span className='line-clamp-2 text-[14px] font-medium text-neutral-900'>{task.title || t('Untitled task')}</span>
                              <span className='mt-auto text-[12px] text-[#0a6be0]'>
                                {task.stage === 'draft' ? t('Drafted by Ebox: keep or discard') : task.actions.map((action) => t(action.label)).join(' · ')}
                              </span>
                            </button>
                          </TrackerRow>
                        ))}
                      </AnimatePresence>
                    </ul>
                  </div>
                </Panel>
              </TrackerRow>
            )}
          </AnimatePresence>

          <Reveal index={next()}>
            <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
              {kpis.map((kpi) => (
                <Kpi
                  key={kpi.id}
                  label={kpi.label}
                  value={kpi.value}
                  hint={kpi.hint}
                  tone={kpi.tone}
                  dot={kpi.dot}
                  spark={kpi.spark}
                  active={lens === kpiLens[kpi.id] && kpi.id !== 'done'}
                  onClick={() => focusLens(kpiLens[kpi.id]!)}
                />
              ))}
            </div>
          </Reveal>

          <Reveal index={next()}>
            <Panel title={t('Pipeline')} meta={t('{{count}} open', { count: open.length })}>
              <Pipeline
                definition={definition}
                tasks={tasks}
                amount={amount}
                selected={stage}
                onSelect={(id) => {
                  setStage(id)
                  if (id) setLens('all')
                }}
              />
            </Panel>
          </Reveal>

          <Reveal index={next()} className='grid grid-cols-[minmax(0,1fr)] gap-4 md:gap-5 lg:grid-cols-[minmax(0,1fr)_300px]'>
            <div id='box-tasks' className='min-w-0 scroll-mt-4'>
              <TaskTable
                state={state}
                me={props.me}
                statuses={statuses}
                amount={amount}
                lenses={lenses}
                lens={lens}
                onLens={(id) => {
                  setLens(id)
                  setStage(null)
                }}
                stage={stage}
                onStage={setStage}
                onOpen={setSelected}
              />
            </div>
            <div className='grid min-w-0 content-start gap-4 md:gap-5'>
              <Deadlines state={state} days={dueView?.days ?? 30} title={dueView?.title ?? 'Due soon'} onOpen={setSelected} />
              {state.upcoming.length > 0 && (
                <Panel title={t('Dates ahead')} meta={state.upcoming.length}>
                  <Upcoming state={state} onOpen={setRecord} />
                </Panel>
              )}
              {extraViews
                // With nothing dated, "nothing due" above says it; an empty month would fill a phone's screen.
                .filter((view) => view.type === 'calendar' && state.tasks.some((task) => task.due_at !== null && task.stage !== 'draft'))
                .map((view) => (
                  <Panel key={view.id} title={t(view.title)}>
                    <div className='pb-4'>
                      <Calendar state={state} onSelect={setSelected} />
                    </div>
                  </Panel>
                ))}
            </div>
          </Reveal>

          {definition.records && (
            <Reveal index={next()}>
              <RecordGallery state={state} canWrite={state.role !== 'viewer'} onOpen={setRecord} onAdd={() => setRecord('new')} />
            </Reveal>
          )}

          {extraViews
            .filter((view) => view.type === 'board')
            .map((view) => (
              <Reveal key={view.id} index={next()}>
                <Board state={state} title={view.title} me={props.me} onOpen={setSelected} amount={amount} />
              </Reveal>
            ))}

          {extraViews.some((view) => view.type === 'stats') && (
            <Reveal index={next()} className='grid grid-cols-[minmax(0,1fr)] items-start gap-4 md:grid-cols-2 md:gap-5'>
              {extraViews
                .filter((view) => view.type === 'stats')
                .map((view, at, list) => (
                  <Panel key={view.id} title={t(view.title)} className={list.length % 2 === 1 && at === list.length - 1 ? 'md:col-span-2' : ''}>
                    <div className='pb-5 [&>div]:px-5'>
                      <Stats state={state} view={view} />
                    </div>
                  </Panel>
                ))}
            </Reveal>
          )}

          <Reveal index={next()}>
            <h2 className='px-1 pt-4 text-[12px] font-semibold tracking-[0.08em] text-neutral-400 uppercase'>{t('Space')}</h2>
          </Reveal>
          <Reveal index={next()} className='grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 md:gap-5 [&_section]:h-full [&_section]:rounded-[20px] [&_section]:border-ink/[0.06] [&_section]:bg-surface'>
            {props.sections('results')}
            <div id='space-people' className='scroll-mt-4'>{props.sections('people')}</div>
            <div id='space-files' className='scroll-mt-4 md:col-span-2'>{props.sections('files')}</div>
            <div className='md:col-span-2'>{props.sections('about')}</div>
          </Reveal>
        </div>
      </div>

      <div ref={composerRef} className='pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-canvas via-canvas/85 to-transparent px-3 pt-10 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:px-8'>
        <div className='pointer-events-auto mx-auto w-full max-w-3xl'>
          {space.role === 'viewer' ? (
            <p className='rounded-2xl bg-surface/90 px-4 py-3 text-center text-[13px] text-neutral-500 shadow-sm'>{t('You can view this space but not write in it.')}</p>
          ) : (
            <Composer
              running={false}
              onSend={start}
              onStop={() => undefined}
              model={props.model}
              people={people.filter((person) => person.user_id !== props.me.id).map((person) => ({ id: person.user_id, name: person.name, handle: person.username }))}
              placeholder={t('Describe a task…')}
            />
          )}
        </div>
      </div>

      {record && (
        <RecordSheet
          spaceId={props.spaceId}
          state={state}
          recordId={record}
          onClose={() => setRecord(null)}
          onChanged={load}
          onOpenTask={(id) => {
            setRecord(null)
            setSelected(id)
          }}
        />
      )}
      {selected && <TaskSheet state={state} spaceId={props.spaceId} me={props.me} threadId={selected} onClose={close} onOpenThread={props.onOpenThread} onChanged={load} />}
    </div>
  )
}
