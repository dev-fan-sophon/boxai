import { ArrowRight, Check, CircleNotch, FileText, UploadSimple } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { assetUrl, boxApi, spaceFileUrl } from '../api'
import type { BoxDefinition, BoxField, BoxState, BoxTask, DeskImage, SpaceFile } from '../api'
import type { Project } from '../api-agents'
import type { PayrollBatch, SpacePayslip } from '../api-payroll'
import { formatAmount, formatDate, formatDay } from '../format'
import { EASE, MOTION } from '../motion'
import { DAY, isFinal, message, stageLabel, vnDay } from './box'
import { Button } from './button'
import { limitOf } from './desk-queue'
import { isFile, valueWords } from './field-value'
import { daysUntil, KINDS, leaf } from './file-kinds'
import { toast } from './liquid-glass/glass-toast'
import { unsettled } from './payslip'
import { AddButton } from './projects'
import { SubtleNumber } from './subtle-number'
import { reduced } from './tracker-row'
import { useTranslatedMap } from '../translation'
import { TranslatedText } from './translatable'

/**
 * The six pictures a desk can lead with. Each draws the same tasks as what the desk is about:
 * a pay run, people moving through steps, sums of money, dates closing in, finished work, or
 * matters in progress. Every part of a picture opens what it stands for.
 */

export type VisualProps = {
  state: BoxState
  /** The tasks this reader sees, without drafts. */
  tasks: BoxTask[]
  yours: Set<string>
  running: Set<string>
  onOpen: (threadId: string) => void
  /** Opens a list of tasks, such as everyone in one step. */
  onList: (title: string, tasks: BoxTask[]) => void
}

/** The way through a desk: its open stages, then the one that means done. */
export const pathOf = (definition: BoxDefinition) => [...definition.stages.filter((stage) => !stage.final), ...definition.stages.filter((stage) => stage.final).slice(0, 1)]

const fieldOf = (state: BoxState): BoxField | undefined => state.definition.fields.find((field) => field.id === state.definition.dashboard?.field)

/** An amount in the field's own currency; the field's label names it, as in "Amount (VND)". */
export const moneyIn = (field: BoxField | undefined) => (value: number) => `${formatAmount(Math.round(value))}${field && /VND|₫|đ\b/.test(field.label) ? '\u00a0₫' : ''}`

export function Quiet(props: { children: ReactNode; onClick?: () => void }) {
  return props.onClick ? (
    <button type='button' onClick={props.onClick} className='t-hover min-h-8 rounded-lg px-2 text-[13px] text-neutral-500 [@media(hover:hover)]:hover:bg-ink/[0.05] [@media(hover:hover)]:hover:text-neutral-800'>
      {props.children}
    </button>
  ) : (
    <p className='py-6 text-center text-[14px] text-neutral-500'>{props.children}</p>
  )
}

/* ---- One run at a time ---- */

/** The month a period names, however it was typed: 2026-11, 11/2026, "Tháng 11 năm 2026". Mirrors the server's periodKey. */
export function periodKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const [, year, month] = /(\d{4})\D+(\d{1,2})(?!\d)/.exec(value) ?? []
  const [, first, last] = /(?<!\d)(\d{1,2})\D+(\d{4})/.exec(value) ?? []
  const [y, m] = year ? [year, month!] : [last, first]
  return y && Number(m) >= 1 && Number(m) <= 12 ? `${y}-${m!.padStart(2, '0')}` : undefined
}

/** A month in the reader's words, or the text as typed when it names none. */
export function monthWords(value: string, language: string): string {
  const key = periodKey(value)
  if (!key) return value
  const [year, month] = key.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, 1)).toLocaleDateString(language, { year: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** Runs in progress, the latest period first; with none, the last one finished. */
export function runsOf(state: BoxState, tasks: BoxTask[]): BoxTask[] {
  const id = state.definition.dashboard?.field ?? ''
  const key = (task: BoxTask) => periodKey(task.fields[id]) ?? ''
  const sorted = tasks.toSorted((a, b) => key(b).localeCompare(key(a)) || b.updated_at - a.updated_at)
  const done = state.definition.stages.find((stage) => stage.final)?.id
  const open = sorted.filter((task) => !isFinal(state.definition, task.stage))
  return open.length > 0 ? open : sorted.filter((task) => task.stage === done).slice(0, 1)
}

export function PeriodVisual(
  props: VisualProps & {
    run: BoxTask
    runs: BoxTask[]
    onRun: (threadId: string) => void
    batch?: PayrollBatch
    previous?: PayrollBatch
    slips: SpacePayslip[]
    onSlip: (id: string) => void
    onImport?: () => void
  }
) {
  const { t, i18n } = useTranslation()
  const { definition } = props.state
  const { run, batch } = props
  const path = pathOf(definition)
  const at = path.findIndex((stage) => stage.id === run.stage)
  const period = fieldOf(props.state)
  const total = definition.fields.find((field) => field.type === 'number' && /gross|amount|total/i.test(field.id)) ?? definition.fields.filter((field) => field.type === 'number').at(-1)
  const value = batch?.total_gross ?? (total ? run.fields[total.id] : undefined)
  const money = moneyIn(total)
  const share = batch && batch.total_gross > 0 ? batch.total_net / batch.total_gross : null
  const change = batch && props.previous && props.previous.total_gross > 0 ? batch.total_gross / props.previous.total_gross - 1 : null
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 })
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-6'>
      {props.runs.length > 1 && (
        <div className='flex flex-wrap gap-1.5'>
          {props.runs.slice(0, 6).map((task) => (
            <button
              key={task.thread_id}
              type='button'
              aria-pressed={task.thread_id === run.thread_id}
              onClick={() => props.onRun(task.thread_id)}
              className={`t-press min-h-8 max-w-56 truncate rounded-full px-3 text-[13px] ${task.thread_id === run.thread_id ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}
            >
              {monthWords(String((period && run && valueWords(period, task.fields[period.id], t)) || task.title), i18n.language)}
            </button>
          ))}
        </div>
      )}

      <ol className='grid gap-1' style={{ gridTemplateColumns: `repeat(${path.length}, minmax(0, 1fr))` }} aria-label={t('Stage')}>
        {path.map((stage, index) => {
          const past = index < at || (index === at && stage.final)
          return (
            <li key={stage.id} aria-current={index === at ? 'step' : undefined}>
              <button type='button' onClick={() => props.onOpen(run.thread_id)} className='block w-full text-left'>
                <span className='block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]'>
                  <span className={`box-bar block h-full rounded-full ${past ? 'bg-emerald-500' : 'bg-[#0a7cff]'}`} style={{ transform: `scaleX(${past || index === at ? 1 : 0})` }} />
                </span>
                <span className={`mt-2 block text-[12px] leading-tight md:text-[13px] ${index === at ? 'font-semibold text-neutral-900' : 'text-neutral-500'}`}>{t(stage.label)}</span>
              </button>
            </li>
          )
        })}
      </ol>

      <div className='grid gap-6 md:grid-cols-2'>
        <div className='min-w-0'>
          <p className='text-[13px] text-neutral-500'>{total?.label}</p>
          {typeof value === 'number' ? (
            <p className='text-[26px] leading-tight font-semibold tracking-[-0.02em] text-neutral-950 md:text-[32px]'>
              <SubtleNumber value={value} format={money} />
            </p>
          ) : (
            props.onImport && (
              <Button variant='primary' className='mt-2' onClick={props.onImport}>
                <UploadSimple size={16} className='mr-1.5' />
                {t('Choose the payroll sheet')}
              </Button>
            )
          )}
          {share !== null && (
            <>
              <div className='mt-3 flex h-3.5 gap-0.5 overflow-hidden rounded-full' aria-hidden>
                <span className='box-bar h-full bg-emerald-500' style={{ flexGrow: share }} />
                <span className='box-bar h-full bg-amber-500' style={{ flexGrow: 1 - share }} />
              </div>
              <p className='mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-neutral-500'>
                <span className='flex items-center gap-1.5'>
                  <span className='size-2 rounded-full bg-emerald-500' />
                  {t('Take-home')} {percent.format(share)}
                </span>
                <span className='flex items-center gap-1.5'>
                  <span className='size-2 rounded-full bg-amber-500' />
                  {t('Deductions and tax')} {percent.format(1 - share)}
                </span>
                {change !== null && (
                  <span>
                    {change >= 0 ? '+' : ''}
                    {percent.format(change)} · {monthWords(props.previous!.period, i18n.language)}
                  </span>
                )}
              </p>
            </>
          )}
        </div>
        {props.slips.length > 0 && (
          <div className='min-w-0'>
            <p className='text-[13px] text-neutral-500'>{t('{{count}} people, one dot each', { count: props.slips.length })}</p>
            <div className='mt-1.5 -ml-1.5 flex max-h-44 flex-wrap overflow-y-auto'>
              {props.slips.map((slip) => {
                const flagged = unsettled(slip)
                return (
                  <button
                    key={slip.id}
                    type='button'
                    title={slip.employee_name}
                    aria-label={`${slip.employee_name}: ${flagged ? t('differs from the rules') : t('checked')}`}
                    onClick={() => props.onSlip(slip.id)}
                    className='t-hover flex size-7 items-center justify-center rounded-full [@media(hover:hover)]:hover:bg-ink/[0.07]'
                  >
                    <span className={`size-3.5 rounded-full transition-colors ${flagged ? 'bg-amber-500 ring-4 ring-amber-500/20' : 'bg-neutral-300'}`} />
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ---- People by stage ---- */

type Row = { key: string; label: string; project?: Project; tasks: BoxTask[] }

function rowsOf(state: BoxState, tasks: BoxTask[], projects: Project[]): Row[] {
  const field = fieldOf(state)
  const open = projects.filter((project) => project.state === 'open')
  const rows: Row[] = open.map((project) => ({ key: project.id, label: project.title, project, tasks: tasks.filter((task) => task.project_id === project.id) }))
  const groups = new Map<string, Row>()
  for (const task of tasks) {
    if (open.some((project) => project.id === task.project_id)) continue
    const value = field ? task.fields[field.id] : undefined
    const label = typeof value === 'string' ? value.trim() : ''
    const key = label.toLowerCase()
    const row = groups.get(key) ?? { key: `group:${key}`, label, tasks: [] }
    row.tasks.push(task)
    groups.set(key, row)
  }
  // A position everyone has left behind makes room for those still being filled.
  const live = [...groups.values()].filter((row) => row.tasks.some((task) => !isFinal(state.definition, task.stage)))
  return [...rows, ...live.sort((a, b) => b.tasks.length - a.tasks.length)]
}

/** `own`: the reader sees only their own tasks, so a project's cells count everyone from its totals. */
export function FunnelVisual(props: VisualProps & { own: boolean; projects: Project[]; onProject: (id: string) => void; /** Adds candidates to a position; left out for someone who only reads. */ onAdd?: (project: Project) => void; onRecord: (id: string) => void }) {
  const { t } = useTranslation()
  const { definition, upcoming } = props.state
  const path = pathOf(definition)
  const rows = rowsOf(props.state, props.tasks, props.projects)
  const tr = useTranslatedMap(rows.map((row) => row.label))
  // A phone fits four stage names in a row; a longer path takes rows of three.
  const columns = { '--path': path.length, '--path-phone': path.length > 4 ? 3 : path.length } as CSSProperties
  const track = 'grid grid-cols-[repeat(var(--path-phone),minmax(0,1fr))] gap-1.5 md:grid-cols-[repeat(var(--path),minmax(0,1fr))]'
  if (rows.length === 0) return <Quiet>{t('Nobody is in progress right now.')}</Quiet>
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-5'>
      <div className='grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-1.5'>
        <div className='hidden md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-2' aria-hidden>
          <span />
          <div className={track} style={columns}>
            {path.map((stage) => (
              <span key={stage.id} className='truncate px-3 pb-1 text-[13px] text-neutral-500'>
                {t(stage.label)}
              </span>
            ))}
          </div>
        </div>
        {rows.slice(0, 8).map((row) => {
          const label = row.label ? tr(row.label) : t('No position yet')
          return (
            <div key={row.key} className='grid grid-cols-[minmax(0,1fr)] gap-1.5 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-2'>
              {row.project ? (
                <span className='flex min-w-0 items-center gap-1'>
                <button type='button' onClick={() => props.onProject(row.project!.id)} className='t-hover flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 rounded-xl px-1 py-1 text-left md:flex-col md:justify-center [@media(hover:hover)]:hover:bg-ink/[0.04]'>
                  <span className='line-clamp-2 text-[14px] font-semibold text-neutral-900'>{label}</span>
                  {row.project.target && (
                    <span className='text-[13px] text-neutral-500 tabular-nums'>{t('{{done}} of {{target}}', { done: row.project.progress.done, target: row.project.target })}</span>
                  )}
                </button>
                {props.onAdd && <AddButton hiring title={label} onClick={() => props.onAdd!(row.project!)} />}
                </span>
              ) : (
                <span className='flex min-w-0 items-center px-1 text-[14px] font-semibold text-neutral-900'>
                  <span className='line-clamp-2'>{label}</span>
                </span>
              )}
              <div className={track} style={columns}>
                {path.map((stage) => {
                  const here = row.tasks.filter((task) => task.stage === stage.id)
                  const count = (props.own && row.project?.progress.stages.find((item) => item.id === stage.id)?.count) || here.length
                  const hot = here.some((task) => props.yours.has(task.thread_id))
                  return (
                    <button
                      key={stage.id}
                      type='button'
                      disabled={here.length === 0}
                      aria-label={`${label}, ${t(stage.label)}: ${count}`}
                      onClick={() => (here.length === 1 ? props.onOpen(here[0]!.thread_id) : props.onList(`${label} · ${t(stage.label)}`, here))}
                      className={`t-hover flex min-h-14 min-w-0 flex-col items-start justify-center gap-1 rounded-xl px-2 py-1.5 md:min-h-16 md:px-3 ${count === 0 ? 'bg-ink/[0.02]' : hot ? 'bg-[#0a7cff]/[0.1]' : 'bg-ink/[0.045]'} enabled:[@media(hover:hover)]:hover:bg-[#0a7cff]/[0.14]`}
                    >
                      <SubtleNumber value={count} className={`text-[18px] leading-none font-semibold ${count === 0 ? 'text-neutral-300' : hot ? 'text-[#0a6be0]' : 'text-neutral-900'}`} />
                      <span className='w-full truncate text-left text-[11px] leading-tight text-neutral-500 md:hidden'>{t(stage.label)}</span>
                      <span className='hidden h-5 max-w-full -space-x-0.5 overflow-hidden md:flex'>
                        {here.slice(0, 4).map((task) => (
                          <Face key={task.thread_id} name={nameOf(task)} hot={props.yours.has(task.thread_id)} />
                        ))}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {rows.length > 8 && <Quiet onClick={() => props.onList(t('In progress'), rows.slice(8).flatMap((row) => row.tasks))}>{t('{{count}} more', { count: rows.length - 8 })}</Quiet>}
      </div>
      {upcoming.length > 0 && (
        <ul className='flex gap-2 overflow-x-auto border-t border-ink/[0.06] pt-4 [scrollbar-width:none]' aria-label={t('Dates ahead')}>
          {upcoming.slice(0, 8).map((item) => (
            <li key={`${item.record_id}-${item.field}`} className='shrink-0'>
              <button type='button' onClick={() => props.onRecord(item.record_id)} title={formatDay(item.date)} className='t-hover flex items-center gap-2 rounded-full border border-ink/[0.08] py-1 pr-3 pl-1 text-[13px] text-neutral-800 [@media(hover:hover)]:hover:border-[#0a7cff]'>
                <DayCap days={daysUntil(item.date)} />
                {item.title} · {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The person a task is about: its record, or the first part of its title. */
const nameOf = (task: BoxTask) => task.record?.title || task.title || '?'

function Face(props: { name: string; hot: boolean }) {
  return (
    <span title={props.name} className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ring-2 ring-surface ${props.hot ? 'bg-[#0a7cff] text-white' : 'bg-neutral-200 text-neutral-700'}`}>
      {Array.from(props.name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

/* ---- Amounts by stage ---- */

const SHADES = ['bg-[#0a7cff]', 'bg-[#0a7cff]/60', 'bg-[#0a7cff]/40', 'bg-[#0a7cff]/25', 'bg-[#0a7cff]/20']

/** Tasks per stage with their sums: everything open, and what was finished this month. */
export function moneyGroups(state: BoxState, tasks: BoxTask[]) {
  const id = state.definition.dashboard?.field ?? ''
  const amount = (task: BoxTask) => (typeof task.fields[id] === 'number' ? (task.fields[id] as number) : 0)
  const month = vnDay(Date.now()).slice(0, 7)
  return pathOf(state.definition).map((stage) => {
    const here = tasks.filter((task) => task.stage === stage.id && amount(task) > 0 && (!stage.final || vnDay(task.updated_at).slice(0, 7) === month)).sort((a, b) => amount(b) - amount(a))
    return { stage, tasks: here, sum: here.reduce((total, task) => total + amount(task), 0), amount }
  })
}

export function MoneyVisual(props: VisualProps) {
  const { t } = useTranslation()
  const { definition } = props.state
  const field = fieldOf(props.state)
  const money = moneyIn(field)
  const groups = moneyGroups(props.state, props.tasks)
  const shown = groups.filter((group) => group.sum > 0)
  const largest = Math.max(1, ...shown.map((group) => group.sum))
  const bare = props.tasks.filter((task) => !isFinal(definition, task.stage) && typeof task.fields[field?.id ?? ''] !== 'number')
  const over = (task: BoxTask) => {
    const limit = limitOf(definition, task)
    return limit !== undefined && limit.value > limit.limit
  }
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-3'>
      {shown.length === 0 && <Quiet>{t('No amounts in progress.')}</Quiet>}
      {/* One band whose widths are the sums; on a phone, a row per stage on the same scale. */}
      <div className='flex flex-col gap-2.5 md:flex-row md:gap-3.5'>
        {shown.map((group) => (
          <div key={group.stage.id} className='flex min-w-0 flex-col gap-1 md:min-w-28 md:gap-2' style={{ flexGrow: group.sum, flexBasis: 0 }}>
            <div className='flex h-6 gap-[3px] max-md:w-(--row) md:h-22' style={{ ['--row' as string]: `${Math.max(12, (group.sum / largest) * 100)}%` }}>
              {group.tasks.slice(0, 16).map((task) => (
                <motion.button
                  key={task.thread_id}
                  type='button'
                  layoutId={reduced() ? undefined : `money-${task.thread_id}`}
                  transition={{ duration: MOTION.slide, ease: EASE.smooth }}
                  title={`${task.title} · ${money(group.amount(task))}`}
                  aria-label={`${task.title}, ${t(group.stage.label)}, ${money(group.amount(task))}${over(task) ? `, ${t('over the limit')}` : ''}`}
                  onClick={() => props.onOpen(task.thread_id)}
                  className={`h-full min-w-1.5 rounded-md md:rounded-lg outline-offset-2 [@media(hover:hover)]:hover:brightness-95 ${over(task) ? 'bg-amber-500' : group.stage.final ? 'bg-neutral-300' : SHADES[Math.min(groups.indexOf(group), SHADES.length - 1)]}`}
                  style={{ flexGrow: group.amount(task), flexBasis: 0 }}
                />
              ))}
            </div>
            <button type='button' onClick={() => props.onList(t(group.stage.label), group.tasks)} className='flex min-w-0 items-baseline justify-between gap-3 text-left text-[13px] text-neutral-500 md:block [@media(hover:hover)]:hover:text-neutral-900'>
              <span className='block truncate'>
                {t(group.stage.label)} · {group.tasks.length}
              </span>
              <span className='block truncate font-semibold text-neutral-900 tabular-nums'>
                <SubtleNumber value={group.sum} format={money} />
              </span>
            </button>
          </div>
        ))}
      </div>
      <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-neutral-500 empty:hidden'>
        {shown.some((group) => group.tasks.some(over)) && (
          <span className='flex items-center gap-1.5'>
            <span className='size-2.5 rounded-[3px] bg-amber-500' />
            {t('Over the limit')}
          </span>
        )}
        {bare.length > 0 && <Quiet onClick={() => props.onList(t('No amount yet'), bare)}>{t('{{count}} without an amount', { count: bare.length })}</Quiet>}
      </div>
    </div>
  )
}

/* ---- What falls due ---- */

type Due = { key: string; title: string; note?: string; day: string; days: number; yours: boolean; open: () => void }

/** Open tasks and tracked record dates, the soonest first. */
export function duesOf(props: Pick<VisualProps, 'state' | 'tasks' | 'yours' | 'onOpen'> & { onRecord: (id: string) => void }): Due[] {
  return [
    ...props.tasks
      .filter((task) => task.due_date && !isFinal(props.state.definition, task.stage))
      .map((task) => ({ key: task.thread_id, title: task.title, note: stageLabel(props.state.definition, task.stage), day: task.due_date!, days: daysUntil(task.due_date!), yours: props.yours.has(task.thread_id), open: () => props.onOpen(task.thread_id) })),
    ...props.state.upcoming.map((item) => ({ key: `${item.record_id}-${item.field}`, title: item.title, note: item.label, day: item.date, days: daysUntil(item.date), yours: false, open: () => props.onRecord(item.record_id) })),
  ].sort((a, b) => a.days - b.days)
}

function DayCap(props: { days: number }) {
  const { t } = useTranslation()
  const { days } = props
  const tone = days <= 7 ? 'bg-rose-600 text-white dark:text-rose-50' : days <= 30 ? 'bg-amber-400 text-black' : 'bg-ink/[0.07] text-neutral-800'
  return (
    <span className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold tabular-nums ${tone}`} title={days < 0 ? t('{{count}} days late', { count: -days }) : t('in {{count}} days', { count: days })}>
      {days}
    </span>
  )
}

const SPAN = 90
/** How much of the width the days take; the rest keeps the last labels inside the card. */
const REACH = 78
const LANES = 6

export function DatesVisual(props: VisualProps & { onRecord: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const dues = duesOf(props)
  const undated = props.tasks.filter((task) => !task.due_date && !isFinal(props.state.definition, task.stage))
  const within = dues.filter((due) => due.days <= SPAN)
  const beyond = dues.length - within.length
  // Each label takes the first lane that is free where it starts, so none covers another.
  const free: number[] = Array.from({ length: LANES }, () => -1)
  const placed = within.flatMap((due) => {
    const left = (Math.max(0, due.days) / SPAN) * REACH
    const lane = free.findIndex((end) => end <= left)
    if (lane === -1) return []
    free[lane] = left + 24
    return [{ due, left, lane }]
  })
  const lanes = Math.max(3, ...placed.map((item) => item.lane + 1))
  const now = Date.now()
  const months = Array.from({ length: 3 }, (_, index) => {
    const today = new Date(now)
    const first = new Date(Date.UTC(today.getFullYear(), today.getMonth() + index + 1, 1))
    return { first, left: (daysUntil(first.toISOString().slice(0, 10)) / SPAN) * REACH }
  }).filter((month) => month.left <= REACH)
  const rest = within.length - placed.length + beyond
  const later = () => props.onList(t('All dates'), props.tasks.filter((task) => task.due_date && !isFinal(props.state.definition, task.stage)))
  const pill = 't-hover flex items-center gap-2 border border-ink/[0.08] bg-surface text-left text-neutral-900 [@media(hover:hover)]:hover:border-[#0a7cff]'
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-3'>
      {within.length === 0 ? (
        <Quiet>{t('Nothing falls due in the next {{count}} days.', { count: SPAN })}</Quiet>
      ) : (
        <>
          <div className='relative hidden md:block' style={{ height: `${lanes * 2.75 + 2}rem` }}>
            <span className='absolute inset-y-0 left-0 w-0.5 rounded-full bg-[#0a7cff]' aria-hidden />
            <span className='absolute top-0 left-2.5 text-[13px] font-medium text-[#0a6be0]'>{t('Today')}</span>
            {months.map(({ first, left }) => (
              // The first of a month right after today would sit on the word "Today".
              <span key={left} className='absolute inset-y-0 border-l border-ink/[0.07] pl-2 text-[13px] text-neutral-500' style={{ left: `${left}%` }}>
                {left > 7 && first.toLocaleDateString(i18n.language, { month: 'long', timeZone: 'UTC' })}
              </span>
            ))}
            {placed.map(({ due, left, lane }) => (
              <button
                key={due.key}
                type='button'
                onClick={due.open}
                title={`${due.title} · ${due.note ?? ''} · ${formatDay(due.day)}`}
                className={`${pill} box-reveal absolute max-w-[22%] rounded-full py-1 pr-3 pl-1 text-[14px]`}
                style={{ left: `calc(${left}% + 6px)`, top: `${lane * 2.75 + 2}rem` }}
              >
                <DayCap days={due.days} />
                <span className='truncate'>{due.title}</span>
              </button>
            ))}
          </div>
          <ul className='grid grid-cols-[minmax(0,1fr)] gap-2 md:hidden'>
            {within.slice(0, 6).map((due) => (
              <li key={due.key}>
                <button type='button' onClick={due.open} className={`${pill} w-full rounded-2xl p-2 pr-3 text-[14px]`}>
                  <DayCap days={due.days} />
                  <span className='min-w-0 flex-1 truncate font-medium'>{due.title}</span>
                  <span className='text-[12px] text-neutral-500 tabular-nums'>{formatDay(due.day)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className='flex flex-wrap gap-2 empty:hidden'>
        {rest > 0 && <Quiet onClick={later}>{t('{{count}} more', { count: rest })}</Quiet>}
        {undated.length > 0 && <Quiet onClick={() => props.onList(t('No date yet'), undated)}>{t('{{count}} without a date', { count: undated.length })}</Quiet>}
      </div>
    </div>
  )
}

/* ---- Finished work ---- */

const IMAGE = /\.(png|jpe?g|webp|gif)$/i

export function ResultsVisual(props: VisualProps & { spaceId: string; stamp: number; onChanged: () => void }) {
  const { t } = useTranslation()
  const { definition } = props.state
  const id = definition.dashboard?.field ?? ''
  const [images, setImages] = useState<Record<string, DeskImage[]>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    boxApi.images(props.spaceId).then(setImages, () => setImages({}))
  }, [props.spaceId, props.stamp])
  const choose = (task: BoxTask, image: DeskImage) => {
    setBusy(true)
    boxApi
      .chooseImage(props.spaceId, task.thread_id, image.asset_id, task.version)
      .then(props.onChanged, (error: unknown) => toast.error(t(message(error))))
      .finally(() => setBusy(false))
  }
  const newest = props.tasks.toSorted((a, b) => Number(isFinal(definition, a.stage)) - Number(isFinal(definition, b.stage)) || Number(props.yours.has(b.thread_id)) - Number(props.yours.has(a.thread_id)) || b.updated_at - a.updated_at)
  const choices = newest.filter((task) => !isFile(task.fields[id]) && (images[task.thread_id]?.length ?? 0) > 0).slice(0, 2)
  const done = newest.filter((task) => isFile(task.fields[id])).slice(0, 6)
  const making = newest.filter((task) => !isFinal(definition, task.stage) && !isFile(task.fields[id]) && !choices.includes(task)).slice(0, 6)
  const shown = [...making, ...done].slice(0, 6)
  // Pictures need the height; documents and work without a result yet do not.
  const shape = shown.some((task) => isFile(task.fields[id]) && IMAGE.test(task.fields[id].name)) ? 'aspect-[4/5]' : 'aspect-[4/3]'
  const wall = 'grid grid-cols-[minmax(0,1fr)] gap-3 max-md:-mx-5 max-md:auto-cols-[14rem] max-md:grid-flow-col max-md:grid-cols-none max-md:overflow-x-auto max-md:px-5 max-md:pb-1 md:grid-cols-3'
  if (choices.length + done.length + making.length === 0) return <Quiet>{t('Nothing in the making.')}</Quiet>
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-6'>
      {choices.map((task) => (
        <section key={task.thread_id} className='grid grid-cols-[minmax(0,1fr)] gap-3'>
          <button type='button' onClick={() => props.onOpen(task.thread_id)} className='justify-self-start text-left text-[15px] font-semibold text-neutral-900 [@media(hover:hover)]:hover:underline'>
            {task.title}
          </button>
          <div className={wall}>
            {images[task.thread_id]!.toReversed().slice(0, 6).map((image, index) => (
              <figure key={image.asset_id} className='box-reveal min-w-0' style={{ ['--i' as string]: index }}>
                <a href={assetUrl(task.thread_id, image.asset_id)} target='_blank' rel='noopener' className='block overflow-hidden rounded-2xl bg-ink/[0.04]'>
                  <img src={assetUrl(task.thread_id, image.asset_id)} alt={image.name} loading='lazy' className='aspect-[4/5] w-full object-cover' />
                </a>
                {task.can_edit && (
                  <figcaption className='mt-2'>
                    <Button className='w-full' disabled={busy} onClick={() => choose(task, image)}>
                      {t('Use this one')}
                    </Button>
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        </section>
      ))}
      {done.length + making.length > 0 && (
        <ul className={wall}>
          {shown.map((task, index) => {
            const value = task.fields[id]
            const file = isFile(value) ? value : undefined
            const finished = isFinal(definition, task.stage)
            return (
              <li key={task.thread_id} className='box-reveal min-w-0' style={{ ['--i' as string]: index }}>
                <button type='button' onClick={() => props.onOpen(task.thread_id)} className='group block w-full text-left'>
                  <span className={`block ${shape} overflow-hidden rounded-2xl ring-1 ring-ink/[0.08] t-hover [@media(hover:hover)]:group-hover:ring-[#0a7cff] ${file ? 'bg-surface' : 'bg-ink/[0.03]'}`}>
                    {file ? (
                      IMAGE.test(file.name) ? (
                        <img src={spaceFileUrl(props.spaceId, file.file)} alt='' loading='lazy' className='size-full object-cover' />
                      ) : (
                        <Page file={props.state.files.find((item) => item.id === file.file)} name={file.name} />
                      )
                    ) : (
                      <span className='flex size-full flex-col items-center justify-center gap-3 text-neutral-400'>
                        {props.running.has(task.thread_id) ? <CircleNotch size={28} className='animate-spin text-[#0a7cff]' /> : <FileText size={32} weight='duotone' />}
                        <span className='text-[13px] text-neutral-500'>{t(stageLabel(definition, task.stage))}</span>
                      </span>
                    )}
                  </span>
                  <span className='mt-2 flex items-center gap-1.5'>
                    <span className='min-w-0 flex-1 truncate text-[14px] font-medium text-neutral-900'>{task.title || t('Untitled task')}</span>
                    {finished && <Check size={14} weight='bold' className='shrink-0 text-emerald-600' aria-label={t('Done')} />}
                    {props.yours.has(task.thread_id) && <span className='size-2 shrink-0 rounded-full bg-[#0a7cff]' title={t('Your turn')} />}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** A document's first page as Ebox understood it: its headline and what it says. */
function Page(props: { file: SpaceFile | undefined; name: string }) {
  const { t } = useTranslation()
  const { file } = props
  const kind = KINDS[file?.facts?.kind ?? 'other']
  return (
    <span className='flex size-full flex-col gap-3 p-4'>
      <span className='flex items-center gap-1.5 text-[12px] text-neutral-500'>
        <kind.icon size={16} weight='duotone' />
        {t(kind.label)}
      </span>
      <span className='line-clamp-3 text-[15px] leading-snug font-semibold text-neutral-900 [overflow-wrap:anywhere]'>{file?.facts?.headline ? <TranslatedText text={file.facts.headline} /> : leaf(props.name)}</span>
      {file?.summary ? (
        <span className='line-clamp-6 text-[13px] leading-relaxed text-neutral-600'>
          <TranslatedText text={file.summary} />
        </span>
      ) : (
        <span className='grid gap-2' aria-hidden>
          {[100, 92, 97, 60].map((width) => (
            <span key={width} className='h-1.5 rounded-full bg-ink/[0.07]' style={{ width: `${width}%` }} />
          ))}
        </span>
      )}
      {file && <span className='mt-auto text-[12px] text-neutral-400 tabular-nums'>{formatDate(file.created_at)}</span>}
    </span>
  )
}

/* ---- Matters in progress ---- */

export function ProgressVisual(props: VisualProps) {
  const { t } = useTranslation()
  const { definition } = props.state
  const stages = definition.stages.filter((stage) => !stage.final)
  const field = fieldOf(props.state)
  // The field's options run from calm to urgent, so the last one leads the list.
  const rank = (task: BoxTask) => (field?.options ?? []).indexOf(String(task.fields[field?.id ?? ''] ?? ''))
  const top = (field?.options?.length ?? 0) - 1
  const open = props.tasks
    .filter((task) => !isFinal(definition, task.stage))
    .sort((a, b) => rank(b) - rank(a) || Number(b.overdue) - Number(a.overdue) || Number(props.yours.has(b.thread_id)) - Number(props.yours.has(a.thread_id)) || (a.due_at ?? Infinity) - (b.due_at ?? Infinity))
  if (open.length === 0) return <Quiet>{t('Everything is done.')}</Quiet>
  return (
    <div>
      <ul className='-mx-2 divide-y divide-ink/[0.06]'>
        {open.slice(0, 8).map((task) => {
          const at = stages.findIndex((stage) => stage.id === task.stage)
          const yours = props.yours.has(task.thread_id)
          return (
            <li key={task.thread_id}>
              <button
                type='button'
                onClick={() => props.onOpen(task.thread_id)}
                className='t-hover grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 rounded-xl px-2 py-3.5 text-left md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8rem] [@media(hover:hover)]:hover:bg-ink/[0.03]'
              >
                <span className='min-w-0'>
                  <span className='line-clamp-2 text-[15px] font-medium text-neutral-900'>{task.title || t('Untitled task')}</span>
                  <span className='flex flex-wrap gap-x-2 text-[13px] font-medium empty:hidden'>
                    {top >= 0 && rank(task) === top && <span className='text-rose-600'>{field?.option_labels?.[top] ?? field?.options?.[top]}</span>}
                    {task.overdue && <span className='text-rose-600'>{t('{{count}} days late', { count: Math.max(1, Math.ceil((Date.now() - task.due_at!) / DAY)) })}</span>}
                  </span>
                </span>
                <span className='flex gap-[3px] max-md:col-span-2 max-md:row-start-2' aria-hidden>
                  {stages.map((stage, index) => (
                    <span key={stage.id} className='h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.07]'>
                      <span className={`box-bar block h-full rounded-full ${index === at && yours ? 'bg-amber-500' : 'bg-[#0a7cff]'}`} style={{ transform: `scaleX(${index <= at ? 1 : 0})` }} />
                    </span>
                  ))}
                </span>
                <span className={`flex items-center justify-end gap-1.5 text-right text-[13px] ${yours ? 'font-medium text-amber-700' : 'text-neutral-500'}`}>
                  {props.running.has(task.thread_id) && <CircleNotch size={13} className='t-spinner shrink-0 animate-spin text-[#0a7cff]' />}
                  {t(stageLabel(definition, task.stage))}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {open.length > 8 && (
        <Quiet onClick={() => props.onList(t('In progress'), open)}>
          <span className='flex items-center gap-1'>
            {t('{{count}} more', { count: open.length - 8 })}
            <ArrowRight size={13} />
          </span>
        </Quiet>
      )}
    </div>
  )
}
