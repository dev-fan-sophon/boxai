import { IdentificationCard, ArrowRight, ArrowSquareOut, ArrowsOutSimple, Copy, Hourglass, LockSimple, Timer, Bell, CaretLeft, CaretRight, Check, CheckCircle, Lightbulb, PencilSimple, Plus, Sparkle, Swap, WarningCircle, X, XCircle } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import i18n from '../i18n'
import { ApiError, boxApi, spaceApi, spaceFileUrl, workspaceApi } from '../api'
import type { BoxDefinition, BoxEvent, BoxField, BoxState, BoxTask, BoxView, FieldValue, Me, SpaceFile, WorkspaceMember } from '../api'
import { FieldEditor, valueWords, ValueChip } from './field-value'
import { TrackerRow } from './tracker-row'
import { WorkflowDiff } from './workflow-diff'
import { daysUntil } from './file-kinds'
import { Avatar } from './avatar'
import { Button } from './button'
import { DateField, Picker } from './controls'
import { TranslatedText } from './translatable'
import { formatAmount, formatDay, formatTime } from '../format'
import { useTranslatedMap } from '../translation'
import { toast } from './liquid-glass/glass-toast'

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const stageLabel = (definition: BoxDefinition, stage: string) =>
  stage === 'draft' ? 'Draft' : (definition.stages.find((item) => item.id === stage)?.label ?? stage)

export const isFinal = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

/** The Box's own wording of a label in the reader's language, agreed when the Box was made, if it has one. */
export function agreed(definition: BoxDefinition, label: string): string | undefined {
  const lang = (i18n.resolvedLanguage ?? i18n.language ?? 'en').slice(0, 2)
  return definition.translations?.[lang]?.[label]
}

/** Every label a Box definition shows: stages, fields and their options, roles, actions, views, and its records. */
function definitionLabels(definition: BoxDefinition): string[] {
  return [
    definition.title,
    ...definition.stages.map((stage) => stage.label),
    ...definition.fields.flatMap((field) => [field.label, ...(field.options ?? [])]),
    ...definition.roles.map((role) => role.label),
    ...definition.actions.map((action) => action.label),
    ...definition.views.map((view) => view.title),
    ...(definition.records ? [definition.records.label, ...definition.records.fields.flatMap((field) => [field.label, ...(field.options ?? [])])] : []),
  ]
}

/** What a Box shows in words that still need a machine translation: labels the Box has no agreed wording for, and task titles. */
export function labelsOf(state: BoxState): string[] {
  const { definition } = state
  // Built-in labels have their own translations in the locale files; a template's labels carry their own.
  return [...definitionLabels(definition), ...state.tasks.flatMap((task) => [task.title, ...task.actions.map((action) => action.label)])].filter(
    (label) => !i18n.exists(label) && agreed(definition, label) === undefined
  )
}

export function localized(state: BoxState, translate: (text: string) => string) {
  const { definition } = state
  const tr = (label: string) => agreed(definition, label) ?? (i18n.exists(label) ? label : translate(label))
  const field = <F extends { label: string; options?: string[] }>(item: F): F => ({ ...item, label: tr(item.label), ...(item.options ? { option_labels: item.options.map(tr) } : {}) })
  return {
    ...state,
    // Review compares stored labels, never a translated live label against a raw draft.
    reviewDefinition: state.draft ? definition : undefined,
    definition: {
      ...definition,
      title: tr(definition.title),
      stages: definition.stages.map((stage) => ({ ...stage, label: tr(stage.label) })),
      // Options stay as stored, since they are the values; option_labels say them in the reader's words.
      fields: definition.fields.map(field),
      roles: definition.roles.map((role) => ({ ...role, label: tr(role.label) })),
      actions: definition.actions.map((action) => ({ ...action, label: tr(action.label) })),
      views: definition.views.map((view) => ({ ...view, title: tr(view.title) })),
      ...(definition.records ? { records: { ...definition.records, label: tr(definition.records.label), fields: definition.records.fields.map(field) } } : {}),
    },
    tasks: state.tasks.map((task) => ({
      ...task,
      title: tr(task.title),
      actions: task.actions.map((action) => ({ ...action, label: tr(action.label), missing: action.missing.map(tr) })),
      evidence: task.evidence.map((item) => ({ ...item, label: tr(item.label) })),
    })),
  }
}

/**
 * A history note with the Box's words instead of its ids: "assignee: An" reads
 * "Assignee: An", a field id its label, and "open → done" the stages' labels.
 * Older notes were written with ids, so this reads them too.
 */
/** An event's detail as readable parts; each translates on its own, so a model does not skip short stage names inside a long note. */
function readableDetail(detail: string, definition: BoxDefinition, t: (key: string) => string): { before: string; text: string }[] {
  const stage = (id: string) => definition.stages.find((item) => item.id === id)?.label ?? id
  const keys: Record<string, string> = { assignee: t('Assignee'), due: t('Due'), title: t('Title') }
  for (const field of definition.fields) keys[field.id] = field.label
  return detail.split(' · ').flatMap((part) => {
      const move = /^([a-z][a-z0-9_]*) → ([a-z][a-z0-9_]*)$/.exec(part)
      if (move) return [{ before: ' · ', text: stage(move[1]!) }, { before: ' → ', text: stage(move[2]!) }]
      const text = part
        .split(', ')
        .map((pair) => {
          const match = /^([a-z][a-z0-9_]*): (.*)$/s.exec(pair)
          if (!match || !keys[match[1]!]) return pair
          const numeric = definition.fields.some((field) => field.id === match[1] && field.type === 'number') && /^-?\d+(\.\d+)?$/.test(match[2]!)
          // The server writes a field marked missing as "unknown" or "n/a".
          const value = match[2] === 'unknown' ? t('Unknown') : match[2] === 'n/a' ? t('Not applicable') : numeric ? formatAmount(Number(match[2])) : match[2]
          return `${keys[match[1]!]}: ${value}`
        })
        .join(', ')
      return [{ before: ' · ', text }]
    })
}

/** Fired when the Box or the Space folder changes, so the other side of the page reloads. */
export const SPACE_CHANGED = 'ebox-space-changed'

export const DAY = 24 * 60 * 60 * 1000
/** The Box's dates are Vietnam days, like due dates. */
export const vnDay = (time: number) => new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

/** Horizontal bars with labels and values, plain CSS so the sidebar stays light. */
export function Bars(props: {
  rows: { key: string; label: string; value: number; tone?: string }[]
  format?: (value: number) => string
  selected?: string | null
  onSelect?: (key: string | null) => void
}) {
  const max = Math.max(1, ...props.rows.map((row) => row.value))
  return (
    <ul className='grid grid-cols-[minmax(0,1fr)] gap-1.5'>
      {props.rows.map((row) => {
        const active = props.selected === row.key
        const body = (
          <>
            <span className='w-24 shrink-0 truncate text-left text-[12px] text-neutral-600'>{row.label}</span>
            <span className='h-5 min-w-0 flex-1 rounded-md bg-ink/[0.04]'>
              <span
                className={`box-bar block h-full rounded-md ${row.tone ?? 'bg-[#0a7cff]/70'} ${active ? 'ring-2 ring-[#0a7cff]' : ''}`}
                style={{ transform: `scaleX(${row.value === 0 ? 0 : Math.max(0.04, row.value / max)})` }}
              />
            </span>
            <span className='w-16 shrink-0 text-right text-[12px] text-neutral-800 tabular-nums'>{props.format ? props.format(row.value) : row.value}</span>
          </>
        )
        return (
          <li key={row.key}>
            {props.onSelect ? (
              <button
                type='button'
                aria-pressed={active}
                className='flex w-full items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-ink/[0.03]'
                onClick={() => props.onSelect!(active ? null : row.key)}
              >
                {body}
              </button>
            ) : (
              <span className='flex items-center gap-2 px-1 py-0.5'>{body}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

type Pick = (id: string) => void

/** A month of due dates; a day lists its tasks. */
export function Calendar(props: { state: BoxState; onSelect: Pick }) {
  const { t, i18n } = useTranslation()
  const today = vnDay(Date.now())
  const [month, setMonth] = useState(today.slice(0, 7))
  const [day, setDay] = useState<string | null>(null)
  const due = props.state.tasks.filter((task) => task.stage !== 'draft' && task.due_date)
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  const first = new Date(Date.UTC(year, monthNumber - 1, 1))
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const lead = (first.getUTCDay() + 6) % 7
  const shift = (by: number) => {
    setMonth(new Date(Date.UTC(year, monthNumber - 1 + by, 1)).toISOString().slice(0, 7))
    setDay(null)
  }
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(i18n.language, { weekday: 'narrow', timeZone: 'UTC' })
  )
  const listed = day
    ? due.filter((task) => task.due_date === day)
    : due.filter((task) => task.due_date!.startsWith(month)).sort((a, b) => a.due_date!.localeCompare(b.due_date!))
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-2 px-3'>
      <div className='flex items-center gap-2'>
        <button type='button' aria-label={t('Previous month')} className='rounded-full p-1 text-neutral-500 hover:bg-ink/[0.05]' onClick={() => shift(-1)}>
          <CaretLeft size={14} />
        </button>
        <span className='flex-1 text-center text-[13px] font-medium text-neutral-800'>
          {first.toLocaleDateString(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </span>
        <button type='button' aria-label={t('Next month')} className='rounded-full p-1 text-neutral-500 hover:bg-ink/[0.05]' onClick={() => shift(1)}>
          <CaretRight size={14} />
        </button>
      </div>
      <div className='grid grid-cols-7 gap-1 text-center text-[11px] text-neutral-400'>
        {weekdays.map((name, i) => (
          <span key={i}>{name}</span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, '0')}`
          const on = due.filter((task) => task.due_date === date)
          const late = on.some((task) => task.overdue)
          return (
            <button
              key={date}
              type='button'
              aria-pressed={day === date}
              aria-label={on.length ? `${date}: ${t('{{count}} due', { count: on.length })}` : date}
              onClick={() => setDay(day === date ? null : date)}
              className={`flex aspect-square flex-col items-center justify-center rounded-lg text-[12px] ${day === date ? 'bg-neutral-900 text-surface' : date === today ? 'bg-[#0a7cff]/10 text-[#0a7cff]' : 'text-neutral-700 hover:bg-ink/[0.04]'}`}
            >
              {i + 1}
              <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${on.length === 0 ? 'bg-transparent' : late ? 'bg-rose-500' : 'bg-[#0a7cff]'}`} />
            </button>
          )
        })}
      </div>
      <ul className='peer empty:hidden'>
        <AnimatePresence>
          {listed.map((task) => (
            <TaskRow key={task.thread_id} task={task} definition={props.state.definition} selected={false} onSelect={() => props.onSelect(task.thread_id)} />
          ))}
        </AnimatePresence>
      </ul>
      <p className='hidden px-2 text-[13px] text-neutral-500 peer-empty:block'>{t('Nothing due.')}</p>
    </div>
  )
}

/** A number field summed, or tasks counted, by stage, month, or assignee. */
export function Stats(props: { state: BoxState; view: BoxView }) {
  const { t, i18n } = useTranslation()
  const { definition } = props.state
  const tasks = props.state.tasks.filter((task) => task.stage !== 'draft')
  const field = definition.fields.find((item) => item.id === props.view.field)
  const by = props.view.by ?? 'stage'
  const totals = new Map<string, { label: string; value: number }>()
  if (by === 'stage') for (const stage of definition.stages) totals.set(stage.id, { label: t(stage.label), value: 0 })
  for (const task of tasks) {
    const key = by === 'stage' ? task.stage : by === 'month' ? vnDay(task.created_at).slice(0, 7) : String(task.assignee_id ?? 0)
    const label = by === 'stage' ? t(stageLabel(definition, task.stage)) : by === 'month' ? key : (task.assignee_name ?? t('Unassigned'))
    const row = totals.get(key) ?? { label, value: 0 }
    row.value += field ? Number(task.fields[field.id]) || 0 : 1
    totals.set(key, row)
  }
  let rows = [...totals.entries()].map(([key, row]) => ({ key, ...row }))
  if (by === 'month') rows = rows.sort((a, b) => a.key.localeCompare(b.key)).slice(-12)
  if (by === 'assignee') rows = rows.sort((a, b) => b.value - a.value)
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const format = (number: number) => number.toLocaleString(i18n.language)
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-2 px-3'>
      <p className='px-1 text-[12px] text-neutral-500'>
        {field ? t('Total {{field}}: {{value}}', { field: field.label, value: format(total) }) : t('{{count}} tasks', { count: total })}
      </p>
      {rows.length === 0 ? <p className='px-1 text-[13px] text-neutral-500'>{t('Nothing here.')}</p> : <Bars rows={rows} format={format} />}
    </div>
  )
}

/** Replacements Ebox proposed when two documents disagree; a person confirms which applies. */
export function SupersedeQueue(props: { spaceId: string; state: BoxState; onChanged: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (props.state.supersessions.length === 0) return null
  const decide = async (id: string, accept: boolean) => {
    setBusy(true)
    try {
      await spaceApi.decideSupersede(props.spaceId, id, accept)
      window.dispatchEvent(new Event(SPACE_CHANGED))
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-2 px-3'>
      {props.state.supersessions.map((item) => (
        <div key={item.id} className='rounded-xl border border-sky-200 bg-sky-50 p-3 text-[13px]'>
          <p className='flex items-start gap-1 font-medium break-all text-sky-900'>
            <Swap size={14} className='mt-0.5 shrink-0' />
            {t('Does {{new}} replace {{old}}?', { new: item.new_path, old: item.old_path })}
          </p>
          {item.reason && <p className='mt-1 text-sky-800'>{item.reason}</p>}
          <p className='mt-1 text-[12px] text-sky-700'>{t('Until someone confirms, Ebox treats both as in force.')}</p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void decide(item.id, true)}>
              {t('Yes, it replaces it')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void decide(item.id, false)}>
              {t('No, both apply')}
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}

/** Which tasks a view shows, in the order it shows them. */
export function select(view: BoxView, state: BoxState, me: Me): BoxTask[] {
  const now = Date.now()
  let tasks = state.tasks.filter((task) => task.stage !== 'draft')
  if (view.stages) tasks = tasks.filter((task) => view.stages!.includes(task.stage))
  if (view.mine === 'assigned') tasks = tasks.filter((task) => task.assignee_id === me.id)
  if (view.mine === 'requested') tasks = tasks.filter((task) => task.requester_id === me.id)
  if (view.type === 'due') {
    const until = now + (view.days ?? 14) * 24 * 60 * 60 * 1000
    tasks = tasks
      .filter((task) => task.due_at !== null && task.due_at < until && !isFinal(state.definition, task.stage))
      .sort((a, b) => a.due_at! - b.due_at!)
  }
  return tasks
}

function TaskRow(props: { task: BoxTask; definition: BoxDefinition; selected: boolean; onSelect: () => void }) {
  const { t } = useTranslation()
  const { task } = props
  return (
    <TrackerRow>
      <button
        type='button'
        onClick={props.onSelect}
        className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left ${props.selected ? 'bg-[#0a7cff]/[0.08]' : 'hover:bg-ink/[0.03]'}`}
      >
        <span className='mt-0.5 shrink-0 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[14px] text-neutral-900'>{task.title || t('Untitled task')}</span>
          <span className='flex flex-wrap items-center gap-x-2 text-[12px] text-neutral-500'>
            <span>{t(stageLabel(props.definition, task.stage))}</span>
            {props.definition.fields
              .filter((field) => field.type === 'number' && typeof task.fields[field.id] === 'number')
              .slice(0, 1)
              .map((field) => (
                <span key={field.id} className='tabular-nums'>· {formatAmount(task.fields[field.id] as number)}</span>
              ))}
            {task.assignee_name && <span>· {task.assignee_name}</span>}
            {task.due_date && (
              <span className={task.overdue ? 'font-medium text-rose-600' : ''}>
                · {task.overdue ? t('Overdue {{date}}', { date: formatDay(task.due_date) }) : t('Due {{date}}', { date: formatDay(task.due_date) })}
              </span>
            )}
          </span>
        </span>
        {task.suggestion && <Sparkle size={14} weight='fill' className='mt-1 shrink-0 text-violet-500' aria-label={t('Ebox suggests a change')} />}
      </button>
    </TrackerRow>
  )
}

/** One task: its fields, the agent's suggestion, the actions the viewer may take, and its trail. */
export function TaskDetail(props: {
  spaceId: string
  threadId: string
  definition: BoxDefinition
  /**
   * The task as the Box last saw it: a change by someone else, or Ebox's suggestion or new title,
   * which leave the version alone, reloads the detail.
   */
  stamp?: string
  manager: boolean
  /** Viewers only read: no Take it. */
  viewer?: boolean
  me: Me
  /** Called when the task goes away: discarded, deleted, or no longer visible. */
  onBack?: () => void
  onOpenThread: (id: string) => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [task, setTask] = useState<(BoxTask & { events: BoxEvent[] }) | null>(null)
  const [note, setNote] = useState('')
  const [noting, setNoting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const back = useRef(props.onBack)
  back.current = props.onBack
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const [folder, setFolder] = useState<SpaceFile[]>([])
  const load = useCallback(() => {
    boxApi.task(props.spaceId, props.threadId).then(setTask, (error: unknown) => {
      // Gone, or moved on with the Space being left: back to the list, nothing to report.
      if (error instanceof ApiError && error.status === 404) return back.current?.()
      toast.error(t(message(error)))
    })
  }, [props.spaceId, props.threadId, t])
  useEffect(load, [load, props.stamp])
  const needsTeam = props.manager || props.definition.fields.some((field) => field.type === 'person')
  const needsFiles = props.definition.fields.some((field) => field.type === 'file')
  useEffect(() => {
    if (needsTeam) workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [needsTeam])
  useEffect(() => {
    if (needsFiles) spaceApi.files(props.spaceId).then(setFolder, () => setFolder([]))
  }, [needsFiles, props.spaceId, props.stamp])

  const run = async (work: () => Promise<unknown>) => {
    // A double tap lands before `busy` disables the buttons; without this the second tap reports a conflict with itself.
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await work()
      setNote('')
      load()
      props.onChanged()
    } catch (error) {
      // Someone else changed the task first: show them what it is now.
      if (error instanceof ApiError && error.status === 409 && /changed since/.test(error.message)) toast.info(t('Someone changed this task, so it was reloaded. Check it and try again.'))
      else toast.error(t(message(error)))
      load()
      props.onChanged()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  if (!task) return <p className='px-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  const { definition } = props
  const suggestion = task.suggestion
  const suggestedStep = suggestion?.action ? definition.actions.find((action) => action.id === suggestion.action) : undefined
  const suggestedAction = suggestedStep?.label
  const forward = task.actions.find((action) => !action.note)
  const notingAction = task.actions.find((action) => action.id === noting)?.label ?? ''
  const notingLabel = i18n.exists(notingAction) ? t(notingAction) : notingAction
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-6'>
      <div className='grid gap-3'>
        <div>
          <p className='flex flex-wrap items-center gap-2 text-[12px] font-medium whitespace-nowrap'>
            <span className='rounded-md bg-ink/[0.05] px-1.5 py-0.5 text-neutral-600 tabular-nums'>#{task.number}</span>
            {task.overdue && <span className='rounded-full bg-rose-50 px-2 py-0.5 text-rose-700'>{t('Overdue')}</span>}
            {task.sla_due && <SlaChip due={task.sla_due} days={task.sla_days ?? 0} />}
            {task.record && (
              <span className='inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-[#0a7cff]/10 px-2 py-0.5 text-[#0a62cc]'>
                <IdentificationCard size={12} weight='bold' />
                <span className='truncate'>#{task.record.number} {task.record.title}</span>
              </span>
            )}
          </p>
          <h3 className='mt-1.5 pr-8 text-[18px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>
            {task.title ? <TranslatedText text={task.title} /> : t('Untitled task')}
          </h3>
          <p className='mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-neutral-500'>
            <Avatar id={task.requester_id} name={task.requester_name} size='xs' ring={false} />
            <span>{t('{{name}} asked', { name: task.requester_name })}</span>
            <span>·</span>
            <span className='tabular-nums'>{formatTime(task.created_at)}</span>
            <button type='button' onClick={() => props.onOpenThread(task.thread_id)} className='ml-auto flex items-center gap-0.5 font-medium text-[#0a7cff] hover:underline'>
              {t('Open the conversation')}
              <ArrowRight size={12} weight='bold' />
            </button>
          </p>
        </div>
        <StageTrack definition={definition} stage={task.stage} />
      </div>

      <dl className='grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-2xl bg-neutral-50/80 p-3 text-[13px]'>
        <dt className='text-neutral-500'>{t('Assignee')}</dt>
        <dd>
          {props.manager ? (
            <Picker
              label={t('Assignee')}
              className='w-full'
              disabled={busy}
              value={task.assignee_id ? String(task.assignee_id) : ''}
              onChange={(value) =>
                void run(() => boxApi.edit(props.spaceId, task.thread_id, { assignee_id: value ? Number(value) : null }, task.version))
              }
              options={[{ value: '', label: t('Unassigned') }, ...team.map((member) => ({ value: String(member.user_id), label: member.display_name || member.username }))]}
            />
          ) : task.assignee_name ? (
            <span className='text-neutral-900'>{task.assignee_name}</span>
          ) : !props.viewer && task.stage !== 'draft' && !isFinal(definition, task.stage) ? (
            <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.edit(props.spaceId, task.thread_id, { assignee_id: props.me.id }, task.version))}>
              {t('Take it')}
            </Button>
          ) : (
            <span className='text-neutral-400'>{t('Unassigned')}</span>
          )}
        </dd>
        <dt className='text-neutral-500'>{t('Due')}</dt>
        <dd>
          {task.can_edit ? (
            <DateInput
              className={task.overdue ? 'text-rose-600' : ''}
              value={task.due_date ?? ''}
              disabled={busy}
              onSave={(value) => void run(() => boxApi.edit(props.spaceId, task.thread_id, { due_date: value || null }, task.version))}
            />
          ) : (
            <span className={task.overdue ? 'text-rose-600' : 'text-neutral-900'}>{task.due_date ?? '—'}</span>
          )}
        </dd>
        {definition.fields.map((field) => (
          <FieldRow
            key={field.id}
            spaceId={props.spaceId}
            field={field}
            value={task.fields[field.id]}
            editable={task.can_edit && !task.locked_fields?.includes(field.id)}
            required={task.actions.some((action) => action.missing.includes(field.label))}
            busy={busy}
            team={team}
            files={folder}
            onSave={(value) => run(() => boxApi.edit(props.spaceId, task.thread_id, { fields: { [field.id]: value } }, task.version))}
          />
        ))}
      </dl>

      {task.duplicate && !task.duplicate.merged && (
        <div className='box-reveal flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[13px]'>
          <Copy size={16} weight='duotone' className='shrink-0 text-amber-600' />
          <p className='min-w-0 flex-1 text-amber-900'>
            {t('This may repeat an open task:')}{' '}
            <button type='button' className='font-semibold underline decoration-amber-300 underline-offset-2' onClick={() => props.onOpenThread(task.duplicate!.thread_id)}>
              #{task.duplicate.number} <TranslatedText text={task.duplicate.title} />
            </button>
          </p>
          {task.can_edit && (
            <div className='flex gap-2'>
              <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.duplicate(props.spaceId, task.thread_id, true, task.version))}>
                {t('Merge into it')}
              </Button>
              <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.duplicate(props.spaceId, task.thread_id, false, task.version))}>
                {t('Keep both')}
              </Button>
            </div>
          )}
        </div>
      )}

      {task.stage === 'draft' && (
        <div className='rounded-xl border border-violet-200 bg-violet-50 p-3 text-[13px]'>
          <p className='text-violet-900'>{t('Ebox drafted this task. Keep it to track it in the Box.')}</p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.draft(props.spaceId, task.thread_id, true))}>
              {t('Keep')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(async () => { await boxApi.draft(props.spaceId, task.thread_id, false); props.onBack?.() })}>
              {t('Discard')}
            </Button>
          </div>
        </div>
      )}

      {suggestion && (
        <div className='box-reveal overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-b from-violet-50 to-surface'>
          <p className='flex items-center gap-1.5 px-3.5 pt-3 text-[13px] font-semibold text-violet-800'>
            <Sparkle size={14} weight='fill' />
            {t('Ebox suggests')}
            <span className='ml-auto text-[11px] font-normal text-violet-500 tabular-nums'>{formatTime(suggestion.at)}</span>
          </p>
          <ul className='mx-3 mt-2.5 divide-y divide-violet-100 rounded-xl bg-surface ring-1 ring-violet-100'>
            {suggestedStep && (
              <SuggestRow label={t('Next step')}>
                <span className='rounded-full bg-violet-100 px-2 py-0.5 font-medium text-violet-800'>{t(suggestedStep.label)}</span>
                <span className='flex min-w-0 items-center gap-1 text-[12px] text-neutral-500'>
                  {t(stageLabel(definition, task.stage))}
                  <ArrowRight size={12} weight='bold' className='shrink-0' />
                  <span className='truncate font-medium text-neutral-800'>{t(stageLabel(definition, suggestedStep.to))}</span>
                </span>
              </SuggestRow>
            )}
            {suggestion.due_date && suggestion.due_date !== task.due_date && (
              <SuggestRow label={t('Due')} before={task.due_date ? formatDay(task.due_date) : undefined} after={formatDay(suggestion.due_date)} />
            )}
            {suggestion.assignee && suggestion.assignee.id !== task.assignee_id && (
              <SuggestRow label={t('Assignee')} before={task.assignee_name ?? undefined} after={suggestion.assignee.name} />
            )}
            {suggestion.fields &&
              Object.entries(suggestion.fields)
                .filter(([key, value]) => JSON.stringify(task.fields[key]) !== JSON.stringify(value))
                .map(([key, value]) => {
                  const field = definition.fields.find((item) => item.id === key)
                  return (
                    <SuggestRow
                      key={key}
                      label={field?.label ?? key}
                      before={valueWords(field, task.fields[key], t)}
                      after={valueWords(field, value, t)}
                      translate={field?.type === 'text' || field?.type === 'select'}
                    />
                  )
                })}
          </ul>
          <p className='px-3.5 pt-2.5 text-[12px] leading-relaxed text-neutral-600'>
            <TranslatedText text={suggestion.reason} />
          </p>
          <div className='flex flex-wrap items-center gap-2 px-3.5 pt-3 pb-3.5'>
            {task.can_accept === false ? (
              <span className='text-[12px] text-violet-700'>{t('Someone who can make this change accepts it.')}</span>
            ) : (
              <Button size='sm' variant='primary' className='active:scale-[0.97]' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, true, task.version))}>
                {task.accepts_changes_only ? t('Accept the details') : t('Accept')}
              </Button>
            )}
            <Button size='sm' className='active:scale-[0.97]' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, false, task.version))}>
              {t('Dismiss')}
            </Button>
            <span className='ml-auto text-[11px] text-violet-500'>{t('Nothing changes until a person accepts.')}</span>
            {task.accepts_changes_only && suggestedAction && (
              <p className='w-full text-[12px] text-violet-700'>{t('“{{action}}” waits for someone who can do it.', { action: t(suggestedAction) })}</p>
            )}
          </div>
        </div>
      )}

      {task.actions.length > 0 && (
        <div className='grid grid-cols-[minmax(0,1fr)] gap-2'>
          {noting && (
            <textarea
              autoFocus
              className='box-reveal min-h-16 w-full rounded-xl border border-ink/[0.1] bg-surface px-3 py-2 text-[13px] outline-none focus:border-[#0a7cff]'
              placeholder={t('Note, needed to: {{actions}}', { actions: notingLabel })}
              value={note}
              maxLength={4000}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => event.key === 'Escape' && (event.stopPropagation(), setNoting(null))}
            />
          )}
          <div className='flex flex-wrap items-start gap-2'>
            {task.actions.map((action) => {
              const blocked = action.missing.length > 0
              const label = i18n.exists(action.label) ? t(action.label) : <TranslatedText text={action.label} />
              return (
                <div key={action.id} className='grid gap-1'>
                  <Button
                    size='sm'
                    // The way forward is blue; rejecting or cancelling, which ask for a note, stay plain.
                    variant={action.id === forward?.id && !blocked ? 'primary' : 'secondary'}
                    disabled={busy || blocked || (action.note && noting === action.id && !note.trim())}
                    onClick={() => {
                      // A step that needs a reason asks for it first, so the note box is there only when it is needed.
                      if (action.note && noting !== action.id) return setNoting(action.id)
                      void run(() => boxApi.act(props.spaceId, task.thread_id, action.id, task.version, note)).then(() => setNoting(null))
                    }}
                  >
                    {blocked && <LockSimple size={12} weight='bold' />}
                    {label}
                    {action.then && <ArrowSquareOut size={12} weight='bold' className='opacity-70' />}
                  </Button>
                  {(blocked || action.for || action.then !== undefined) && (
                    <span className='flex max-w-56 flex-wrap gap-1 px-1 text-[11px] leading-snug'>
                      {blocked && (
                        <span className='text-amber-700'>
                          {t('Needs')}: {action.missing.map((item) => (i18n.exists(item) ? t(item) : item)).join(' · ')}
                        </span>
                      )}
                      {action.for && <span className='text-violet-700'>{t('For {{name}}', { name: action.for })}</span>}
                      {action.then !== undefined && (
                        <span className='text-neutral-500'>{action.then ? t('Then drafts it in {{space}}', { space: action.then }) : t('No Space to hand it on to yet')}</span>
                      )}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {task.actions.length === 0 && task.stage !== 'draft' && !isFinal(definition, task.stage) && (
        // Nothing for this reader to do: say whose turn it is, so an empty panel does not read as stuck.
        <p className='flex flex-wrap items-center gap-1.5 rounded-xl bg-ink/[0.03] px-3 py-2 text-[12px] text-neutral-500'>
          <Hourglass size={14} className='shrink-0' />
          {t('Next step by')}
          {[
            ...new Set(
              definition.actions
                .filter((action) => action.from.includes(task.stage))
                .flatMap((action) => action.by)
                .map((who) =>
                  who === 'manager'
                    ? t('Manager')
                    : who === 'assignee'
                      ? (task.assignee_name ?? t('Assignee'))
                      : who === 'requester'
                        ? task.requester_name
                        : (definition.roles.find((role) => `role:${role.id}` === who)?.label ?? who)
                )
            ),
          ].map((name) => (
            <span key={name} className='rounded-full bg-surface px-2 py-0.5 font-medium text-neutral-700 ring-1 ring-ink/[0.06]'>
              {name}
            </span>
          ))}
        </p>
      )}

      <section>
        <h4 className='text-[12px] font-semibold tracking-[0.04em] text-neutral-500 uppercase'>{t('History')}</h4>
        <ol className='mt-2.5'>
          {task.events.map((event, index) => (
            <HistoryEntry key={event.id} event={event} definition={definition} last={index === task.events.length - 1} />
          ))}
        </ol>
      </section>
    </div>
  )
}

/** How long the task may still stay in its stage, in working days: calm, then amber on the last day, rose once past. */
function SlaChip(props: { due: string; days: number }) {
  const { t } = useTranslation()
  const left = daysUntil(props.due)
  const tone = left < 0 ? 'bg-rose-50 text-rose-700' : left <= 1 ? 'bg-amber-50 text-amber-700' : 'bg-neutral-100 text-neutral-600'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${tone}`} title={t('This stage allows {{count}} working days', { count: props.days })}>
      <Timer size={12} weight='bold' />
      {left < 0 ? t('Stage late by {{count}} days', { count: -left }) : left === 0 ? t('Stage due today') : t('Stage due {{day}}', { day: formatDay(props.due) })}
    </span>
  )
}

/** Where the task is on the Box's way to done: one bar per stage, filled up to the current one. A cancelled or rejected task shows that instead. */
function StageTrack(props: { definition: BoxDefinition; stage: string }) {
  const { t } = useTranslation()
  const { stages } = props.definition
  const path = [...stages.filter((stage) => !stage.final), ...stages.filter((stage) => stage.final).slice(0, 1)]
  const at = path.findIndex((stage) => stage.id === props.stage)
  const off = at === -1 ? stages.find((stage) => stage.id === props.stage) : undefined
  return (
    <div>
      <ol className='flex gap-1' aria-label={t('Stage')}>
        {path.map((stage, index) => {
          const reached = at >= index
          const current = at === index
          return (
            <li key={stage.id} className='min-w-0 flex-1' aria-current={current ? 'step' : undefined}>
              <span className='block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]'>
                <span
                  className={`box-bar block h-full rounded-full ${reached ? (index === path.length - 1 ? 'bg-emerald-500' : 'bg-[#0a7cff]') : ''} ${current && index < path.length - 1 ? 'box-live' : ''}`}
                  style={{ width: reached ? '100%' : '0%', transitionDelay: `${index * 70}ms` }}
                />
              </span>
              <span className={`mt-1.5 block truncate text-[11px] ${current ? 'font-semibold text-neutral-900' : reached ? 'text-neutral-600' : 'text-neutral-400'}`}>
                {t(stage.label)}
              </span>
            </li>
          )
        })}
      </ol>
      {off && props.stage !== 'draft' && (
        <p className='mt-2 inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[12px] font-medium text-rose-700'>
          <XCircle size={14} weight='fill' />
          {t(off.label)}
        </p>
      )}
      {props.stage === 'draft' && (
        <p className='mt-2 inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-0.5 text-[12px] font-medium text-violet-700'>
          <Sparkle size={12} weight='fill' />
          {t('Draft')}
        </p>
      )}
    </div>
  )
}

/** One change Ebox proposes: what it is now, struck through, and what it would be. */
function SuggestRow(props: { label: string; before?: string; after?: string; translate?: boolean; children?: ReactNode }) {
  return (
    <li className='grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2 px-3 py-2 text-[13px]'>
      <span className='truncate text-[12px] text-neutral-500'>{props.label}</span>
      <span className='flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1'>
        {props.children ?? (
          <>
            {props.before !== undefined && (
              <>
                <span className='truncate text-neutral-400 line-through decoration-neutral-300'>{props.before}</span>
                <ArrowRight size={12} weight='bold' className='shrink-0 text-violet-400' />
              </>
            )}
            <span className='min-w-0 font-medium text-violet-900'>{props.after && props.translate ? <TranslatedText text={props.after} /> : (props.after ?? '—')}</span>
          </>
        )}
      </span>
    </li>
  )
}

/** How each kind of event looks on the task's timeline. */
function eventLook(event: BoxEvent, definition: BoxDefinition): { icon: Icon; tone: string } {
  if (event.via === 'agent' || event.action === 'suggest' || event.action === 'draft' || event.action === 'ask') return { icon: Sparkle, tone: 'bg-violet-100 text-violet-700' }
  if (event.action === 'create') return { icon: Plus, tone: 'bg-sky-100 text-sky-700' }
  if (event.action === 'edit') return { icon: PencilSimple, tone: 'bg-neutral-100 text-neutral-600' }
  if (event.action === 'confirm') return { icon: Check, tone: 'bg-emerald-100 text-emerald-700' }
  if (event.action === 'dismiss' || event.action === 'discard') return { icon: X, tone: 'bg-neutral-100 text-neutral-500' }
  if (event.action === 'overdue') return { icon: Bell, tone: 'bg-rose-100 text-rose-700' }
  if (event.action === 'reminder') return { icon: Bell, tone: 'bg-amber-100 text-amber-700' }
  const action = definition.actions.find((item) => item.id === event.action)
  if (action?.note) return { icon: XCircle, tone: 'bg-rose-100 text-rose-700' }
  if (action && definition.stages.find((stage) => stage.id === action.to)?.final) return { icon: CheckCircle, tone: 'bg-emerald-100 text-emerald-700' }
  return { icon: ArrowRight, tone: 'bg-sky-100 text-sky-700' }
}

function HistoryEntry(props: { event: BoxEvent; definition: BoxDefinition; last: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { event, definition } = props
  const look = eventLook(event, definition)
  const Glyph = look.icon
  const parts = event.detail ? readableDetail(event.detail, definition, t) : []
  const long = event.detail.length > 140
  return (
    <li className='relative flex gap-3 pb-3.5 last:pb-0'>
      {!props.last && <span className='absolute top-6 bottom-0 left-[11px] w-px bg-ink/[0.07]' aria-hidden />}
      <span className={`relative flex size-6 shrink-0 items-center justify-center rounded-full ${look.tone}`}>
        <Glyph size={12} weight='bold' />
      </span>
      <div className='min-w-0 flex-1 pt-0.5'>
        <p className='text-[13px] text-neutral-700'>
          <span className='font-medium text-neutral-900'>{event.actor_name}</span>
          {event.via === 'agent' && <span className='ml-1 rounded bg-violet-50 px-1 py-px text-[10px] font-semibold text-violet-700'>{t('via Ebox')}</span>}{' '}
          {t(definition.actions.find((action) => action.id === event.action)?.label ?? event.action)}
          <span className='ml-1.5 text-[11px] text-neutral-400 tabular-nums'>{formatTime(event.created_at)}</span>
        </p>
        {parts.length > 0 && (
          <button
            type='button'
            disabled={!long}
            onClick={() => setOpen((value) => !value)}
            className={`mt-1 block w-full rounded-xl bg-neutral-50 px-2.5 py-1.5 text-left text-[12px] leading-relaxed text-neutral-600 ${long ? 'cursor-pointer hover:bg-neutral-100' : 'cursor-default'}`}
          >
            <span className={open || !long ? '' : 'line-clamp-2'}>
              {parts.map((part, index) => (
                <span key={index}>
                  {index > 0 && part.before}
                  <TranslatedText text={part.text} />
                </span>
              ))}
            </span>
          </button>
        )}
      </div>
    </li>
  )
}

/**
 * A date typed or picked: it saves once the date is whole, when the field is
 * left or on Enter, so typing a year digit by digit never saves half a date.
 */
function DateInput(props: { value: string; disabled: boolean; className?: string; onSave: (value: string) => void }) {
  const { t } = useTranslation()
  return (
    <DateField
      label={t('Due')}
      value={props.value}
      disabled={props.disabled}
      className={props.className}
      onChange={(value) => value !== props.value && props.onSave(value)}
    />
  )
}

function FieldRow(props: {
  spaceId: string
  field: BoxField
  value: FieldValue | undefined
  editable: boolean
  required: boolean
  busy: boolean
  team: WorkspaceMember[]
  files: SpaceFile[]
  onSave: (value: unknown) => Promise<unknown>
}) {
  return (
    <>
      <dt className='flex items-center gap-1 text-neutral-500'>
        <span className='truncate'>{props.field.label}</span>
        {props.required && <span className='size-1.5 shrink-0 rounded-full bg-amber-400' aria-hidden />}
      </dt>
      <dd className='min-w-0'>
        {props.editable ? (
          <FieldEditor field={props.field} value={props.value} busy={props.busy} team={props.team} files={props.files} required={props.required} onSave={props.onSave} />
        ) : (
          <ValueChip field={props.field} value={props.value} onOpenFile={(id) => window.open(spaceFileUrl(props.spaceId, id), '_blank', 'noopener')} />
        )}
      </dd>
    </>
  )
}

/** What waits on the Space's managers: a Box definition Ebox drafted and knowledge notes to approve. */
export function ManagerQueue(props: { spaceId: string; state: BoxState & { reviewDefinition?: BoxDefinition }; onChanged: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const { draft, knowledge } = props.state
  if (!draft && knowledge.length === 0) return null
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-2 px-3'>
      {draft && (
        <div className='min-w-0 overflow-hidden rounded-2xl border border-ink/[0.1] bg-surface text-[13px] [overflow-wrap:anywhere]'>
          <header className='flex items-start gap-2.5 px-3 py-3'>
            <span className='rounded-lg bg-violet-50 p-1.5 text-violet-700'><Swap size={18} weight='bold' /></span>
            <div>
              <h4 className='font-semibold text-neutral-900'>
                {t('New Box version {{version}} by {{name}}', { version: draft.version, name: draft.author_name })}
                {draft.via === 'agent' && ` (${t('via Ebox')})`}
              </h4>
              {draft.note && <p className='mt-0.5 text-neutral-600'><TranslatedText text={draft.note} /></p>}
            </div>
          </header>
          <WorkflowDiff state={props.state} before={props.state.reviewDefinition ?? props.state.definition} draft={draft} />
          <div className='flex flex-wrap items-center gap-2 border-t border-ink/[0.06] p-3'>
            <p className='mr-auto text-[12px] text-neutral-600'>{t('Nothing changes until a manager publishes.')}</p>
            <Button className='motion-reduce:transition-none motion-reduce:active:scale-100' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.decide(props.spaceId, draft.version, true))}>
              {t('Publish')}
            </Button>
            <Button className='motion-reduce:transition-none motion-reduce:active:scale-100' disabled={busy} onClick={() => void run(() => boxApi.decide(props.spaceId, draft.version, false))}>
              {t('Discard')}
            </Button>
          </div>
        </div>
      )}
      {knowledge.map((note) => (
        <details key={note.id} className='rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[13px]'>
          <summary className='flex cursor-pointer items-center gap-1 font-medium text-emerald-900'>
            <Lightbulb size={14} weight='fill' />
            {t('Knowledge to approve: {{name}}', { name: note.name })}
          </summary>
          <pre className='mt-2 max-h-60 overflow-auto text-[12px] whitespace-pre-wrap text-emerald-950'>{note.content}</pre>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.knowledge(props.spaceId, note.id, true))}>
              {t('Add to knowledge/')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.knowledge(props.spaceId, note.id, false))}>
              {t('Discard')}
            </Button>
          </div>
        </details>
      ))}
    </div>
  )
}

/**
 * Beside a Space task: that task's Box card (stage, details, actions, history),
 * with the way to the Space's whole Box page.
 */
export function TaskPanel(props: { spaceId: string; me: Me; focus: string; onOpenThread: (id: string) => void; onOpenBox: () => void; onClose?: () => void }) {
  const { t } = useTranslation()
  const [raw, setState] = useState<BoxState | null>(null)
  const tr = useTranslatedMap(raw ? labelsOf(raw) : [])
  const state = raw ? localized(raw, tr) : null
  const [failed, setFailed] = useState('')
  const load = useCallback(() => {
    boxApi.get(props.spaceId).then(
      (value) => {
        setState(value)
        setFailed('')
      },
      (error: unknown) => setFailed(message(error))
    )
  }, [props.spaceId])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // Other people act on the task too.
  useEffect(() => {
    const timer = setInterval(load, 15_000)
    return () => clearInterval(timer)
  }, [load])

  const task = state?.tasks.find((item) => item.thread_id === props.focus)
  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex items-center gap-2 px-4 pt-3 pb-2'>
        <h2 className='min-w-0 flex-1 truncate text-[13px] font-medium tracking-wide text-neutral-500 uppercase'>{state ? t(state.definition.title) : t('Box')}</h2>
        <button
          type='button'
          onClick={props.onOpenBox}
          className='flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-medium text-[#0a7cff] transition-colors duration-150 hover:bg-[#0a7cff]/[0.08]'
        >
          {t('Open Box')}
          <ArrowsOutSimple size={14} />
        </button>
        {props.onClose && (
          <button type='button' aria-label={t('Close the Box')} className='rounded-full p-1.5 text-neutral-500 hover:bg-ink/[0.05]' onClick={props.onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        {failed ? (
          <p className='flex items-center gap-1 px-4 text-[13px] text-rose-600'>
            <WarningCircle size={14} />
            {t(failed)}
          </p>
        ) : !state ? null : task ? (
          <TaskDetail
            key={task.thread_id}
            spaceId={props.spaceId}
            threadId={task.thread_id}
            definition={state.definition}
            stamp={`${task.version}:${task.updated_at}:${task.title}`}
            manager={state.role === 'manager'}
            viewer={state.role === 'viewer'}
            me={props.me}
            onOpenThread={props.onOpenThread}
            onChanged={load}
          />
        ) : (
          <p className='px-4 text-[13px] text-neutral-500'>{t('This conversation is not a task in the Box.')}</p>
        )}
      </div>
    </div>
  )
}
