import { ArrowsOutSimple, CaretLeft, CaretRight, FileText, Lightbulb, Sparkle, Swap, WarningCircle, X } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import i18n from '../i18n'
import { ApiError, boxApi, spaceApi, spaceFileUrl, workspaceApi } from '../api'
import type { BoxDefinition, BoxEvent, BoxState, BoxTask, BoxView, Me, WorkspaceMember } from '../api'
import { Button } from './button'
import { TranslatedText } from './translatable'
import { formatAmount, formatDate, formatDay, formatTime } from '../format'
import { useTranslatedMap } from '../translation'
import type { SpaceSectionId } from './space'
import { toast } from './liquid-glass/glass-toast'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const stageLabel = (definition: BoxDefinition, stage: string) =>
  stage === 'draft' ? 'Draft' : (definition.stages.find((item) => item.id === stage)?.label ?? stage)

const isFinal = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

/** What a Box shows in words: the labels its definition declares, the actions offered, and task titles. */
function labelsOf(state: BoxState): string[] {
  const { definition } = state
  // Built-in labels have their own translations in the locale files.
  return [
    definition.title,
    ...definition.stages.map((stage) => stage.label),
    ...definition.fields.map((field) => field.label),
    ...definition.roles.map((role) => role.label),
    ...definition.actions.map((action) => action.label),
    ...definition.views.map((view) => view.title),
    ...state.tasks.flatMap((task) => [task.title, ...task.actions.map((action) => action.label)]),
  ].filter((label) => !i18n.exists(label))
}

function localized(state: BoxState, translate: (text: string) => string): BoxState {
  const { definition } = state
  const tr = (label: string) => (i18n.exists(label) ? label : translate(label))
  return {
    ...state,
    definition: {
      ...definition,
      title: tr(definition.title),
      stages: definition.stages.map((stage) => ({ ...stage, label: tr(stage.label) })),
      fields: definition.fields.map((field) => ({ ...field, label: tr(field.label) })),
      roles: definition.roles.map((role) => ({ ...role, label: tr(role.label) })),
      actions: definition.actions.map((action) => ({ ...action, label: tr(action.label) })),
      views: definition.views.map((view) => ({ ...view, title: tr(view.title) })),
    },
    tasks: state.tasks.map((task) => ({ ...task, title: tr(task.title), actions: task.actions.map((action) => ({ ...action, label: tr(action.label) })) })),
  }
}

/**
 * A history note with the Box's words instead of its ids: "assignee: An" reads
 * "Assignee: An", a field id its label, and "open → done" the stages' labels.
 * Older notes were written with ids, so this reads them too.
 */
function readableDetail(detail: string, definition: BoxDefinition, t: (key: string) => string): string {
  const stage = (id: string) => definition.stages.find((item) => item.id === id)?.label ?? id
  const keys: Record<string, string> = { assignee: t('Assignee'), due: t('Due'), title: t('Title') }
  for (const field of definition.fields) keys[field.id] = field.label
  return detail
    .split(' · ')
    .map((part) => {
      const move = /^([a-z][a-z0-9_]*) → ([a-z][a-z0-9_]*)$/.exec(part)
      if (move) return `${stage(move[1]!)} → ${stage(move[2]!)}`
      return part
        .split(', ')
        .map((pair) => {
          const match = /^([a-z][a-z0-9_]*): (.*)$/s.exec(pair)
          if (!match || !keys[match[1]!]) return pair
          const numeric = definition.fields.some((field) => field.id === match[1] && field.type === 'number') && /^-?\d+(\.\d+)?$/.test(match[2]!)
          return `${keys[match[1]!]}: ${numeric ? formatAmount(Number(match[2])) : match[2]}`
        })
        .join(', ')
    })
    .join(' · ')
}

/** Fired when the Box or the Space folder changes, so the other side of the page reloads. */
export const SPACE_CHANGED = 'ebox-space-changed'

const DAY = 24 * 60 * 60 * 1000
/** The Box's dates are Vietnam days, like due dates. */
const vnDay = (time: number) => new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)

/** Horizontal bars with labels and values, plain CSS so the sidebar stays light. */
function Bars(props: {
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
            <span className='h-5 min-w-0 flex-1 rounded-md bg-black/[0.04]'>
              <span
                className={`block h-full rounded-md ${row.tone ?? 'bg-[#0a7cff]/70'} ${active ? 'ring-2 ring-[#0a7cff]' : ''}`}
                style={{ width: `${row.value === 0 ? 0 : Math.max(4, (row.value / max) * 100)}%` }}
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
                className='flex w-full items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-black/[0.03]'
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

function Stat(props: { label: string; value: number; tone?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type='button'
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`rounded-xl border bg-white px-3 py-2 text-left hover:bg-black/[0.02] ${props.active ? 'border-[#0a7cff]' : 'border-black/[0.07]'}`}
    >
      <span className={`block text-[20px] font-semibold tabular-nums ${props.tone ?? 'text-neutral-900'}`}>{props.value}</span>
      <span className='block text-[12px] text-neutral-500'>{props.label}</span>
    </button>
  )
}

type Pick = (id: string) => void

/** Counts that matter today and every stage as a bar; a count or bar filters the list below. */
function Overview(props: { state: BoxState; me: Me; onSelect: Pick }) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<string | null>(null)
  const { definition } = props.state
  const now = Date.now()
  const tasks = props.state.tasks.filter((task) => task.stage !== 'draft')
  const open = tasks.filter((task) => !isFinal(definition, task.stage))
  const month = vnDay(now).slice(0, 7)
  const groups: Record<string, BoxTask[]> = {
    mine: open.filter((task) => task.assignee_id === props.me.id),
    overdue: open.filter((task) => task.overdue),
    week: open.filter((task) => task.due_at !== null && !task.overdue && task.due_at < now + 7 * DAY),
    // The first final stage is the one that means done (Paid, Received); later ones are rejected or cancelled.
    done: tasks.filter((task) => task.stage === definition.stages.find((stage) => stage.final)?.id && vnDay(task.updated_at).slice(0, 7) === month),
  }
  const shown = filter === null ? [] : (groups[filter] ?? tasks.filter((task) => task.stage === filter))
  const pick = (key: string) => setFilter((current) => (current === key ? null : key))
  const cards = [
    { key: 'mine', label: t('Assigned to me'), tone: undefined },
    { key: 'overdue', label: t('Overdue'), tone: 'text-rose-600' },
    { key: 'week', label: t('Due this week'), tone: 'text-amber-600' },
    { key: 'done', label: t('Done this month'), tone: 'text-emerald-600' },
  ]
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-3 px-3'>
      <div className='grid grid-cols-2 gap-2'>
        {cards.map((card) => (
          <Stat
            key={card.key}
            label={card.label}
            value={groups[card.key]!.length}
            tone={groups[card.key]!.length ? card.tone : undefined}
            active={filter === card.key}
            onClick={() => pick(card.key)}
          />
        ))}
      </div>
      <section>
        <h3 className='mb-1 px-1 text-[12px] font-semibold text-neutral-500'>{t('By stage')}</h3>
        <Bars
          rows={definition.stages.map((stage) => ({
            key: stage.id,
            label: t(stage.label),
            value: tasks.filter((task) => task.stage === stage.id).length,
            tone: stage.final ? 'bg-emerald-500/60' : undefined,
          }))}
          selected={filter}
          onSelect={setFilter}
        />
      </section>
      {filter !== null &&
        (shown.length === 0 ? (
          <p className='px-2 text-[13px] text-neutral-500'>{t('Nothing here.')}</p>
        ) : (
          <ul>
            {shown.map((task) => (
              <TaskRow key={task.thread_id} task={task} definition={definition} selected={false} onSelect={() => props.onSelect(task.thread_id)} />
            ))}
          </ul>
        ))}
    </div>
  )
}

/** A month of due dates; a day lists its tasks. */
function Calendar(props: { state: BoxState; onSelect: Pick }) {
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
        <button type='button' aria-label={t('Previous month')} className='rounded-full p-1 text-neutral-500 hover:bg-black/[0.05]' onClick={() => shift(-1)}>
          <CaretLeft size={14} />
        </button>
        <span className='flex-1 text-center text-[13px] font-medium text-neutral-800'>
          {first.toLocaleDateString(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </span>
        <button type='button' aria-label={t('Next month')} className='rounded-full p-1 text-neutral-500 hover:bg-black/[0.05]' onClick={() => shift(1)}>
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
              className={`flex aspect-square flex-col items-center justify-center rounded-lg text-[12px] ${day === date ? 'bg-neutral-900 text-white' : date === today ? 'bg-[#0a7cff]/10 text-[#0a7cff]' : 'text-neutral-700 hover:bg-black/[0.04]'}`}
            >
              {i + 1}
              <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${on.length === 0 ? 'bg-transparent' : late ? 'bg-rose-500' : 'bg-[#0a7cff]'}`} />
            </button>
          )
        })}
      </div>
      {listed.length === 0 ? (
        <p className='px-2 text-[13px] text-neutral-500'>{t('Nothing due.')}</p>
      ) : (
        <ul>
          {listed.map((task) => (
            <TaskRow key={task.thread_id} task={task} definition={props.state.definition} selected={false} onSelect={() => props.onSelect(task.thread_id)} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** A number field summed, or tasks counted, by stage, month, or assignee. */
function Stats(props: { state: BoxState; view: BoxView }) {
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

/** The folder's newest uploads with what changed, so a new rule is seen where the work happens. */
function FileActivity(props: { spaceId: string; state: BoxState }) {
  const { t } = useTranslation()
  if (props.state.files.length === 0) return <p className='px-5 text-[13px] text-neutral-500'>{t('No files yet.')}</p>
  return (
    <ol className='grid grid-cols-1 gap-2 px-3'>
      {props.state.files.map((file) => (
        <li key={file.id} className={`rounded-xl border border-black/[0.06] bg-white px-3 py-2 ${file.current && file.state === 'active' ? '' : 'opacity-60'}`}>
          <a href={spaceFileUrl(props.spaceId, file.id)} className='flex items-center gap-1.5 text-[13px] font-medium text-neutral-900'>
            <FileText size={14} className='shrink-0 text-neutral-400' />
            <span className='min-w-0 flex-1 truncate'>{file.path}</span>
            <span className='shrink-0 rounded-md bg-black/[0.05] px-1.5 text-[11px] text-neutral-600'>v{file.version}</span>
          </a>
          <p className='text-[12px] text-neutral-500'>
            {file.uploader_name} · {formatDate(file.created_at)}
            {file.effective_from && ` · ${t('from {{date}}', { date: file.effective_from })}`}
            {file.state === 'superseded' && ` · ${t('Replaced')}`}
          </p>
          {file.changes ? (
            <ul className='mt-1 list-disc pl-4 text-[12px] text-neutral-700'>
              {file.changes.split('\n').map((line, index) => (
                <li key={index}>
                  <TranslatedText text={line} />
                </li>
              ))}
            </ul>
          ) : (
            file.summary && (
              <p className='mt-1 line-clamp-2 text-[12px] text-neutral-600'>
                <TranslatedText text={file.summary} />
              </p>
            )
          )}
        </li>
      ))}
    </ol>
  )
}

/** Replacements Ebox proposed when two documents disagree; a person confirms which applies. */
function SupersedeQueue(props: { spaceId: string; state: BoxState; onChanged: () => void }) {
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
function select(view: BoxView, state: BoxState, me: Me): BoxTask[] {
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
    <li>
      <button
        type='button'
        onClick={props.onSelect}
        className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left ${props.selected ? 'bg-[#0a7cff]/[0.08]' : 'hover:bg-black/[0.03]'}`}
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
    </li>
  )
}

/** One task: its fields, the agent's suggestion, the actions the viewer may take, and its trail. */
function TaskDetail(props: {
  spaceId: string
  threadId: string
  definition: BoxDefinition
  /** The task's version as the Box last saw it: a change by someone else, or by Ebox, reloads the detail. */
  version?: number
  manager: boolean
  /** Viewers only read: no Take it. */
  viewer?: boolean
  me: Me
  onBack: () => void
  onOpenThread: (id: string) => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [task, setTask] = useState<(BoxTask & { events: BoxEvent[] }) | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const back = useRef(props.onBack)
  back.current = props.onBack
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const load = useCallback(() => {
    boxApi.task(props.spaceId, props.threadId).then(setTask, (error: unknown) => {
      // Gone, or moved on with the Space being left: back to the list, nothing to report.
      if (error instanceof ApiError && error.status === 404) return back.current()
      toast.error(t(message(error)))
    })
  }, [props.spaceId, props.threadId, t])
  useEffect(load, [load, props.version])
  useEffect(() => {
    if (props.manager) workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [props.manager])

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
  const suggestedAction = suggestion?.action ? definition.actions.find((action) => action.id === suggestion.action)?.label : undefined
  const needsNote = task.actions.some((action) => action.note)
  const forward = task.actions.find((action) => !action.note) ?? (task.actions.length === 1 ? task.actions[0] : undefined)
  const noteFor = task.actions.filter((action) => action.note).map((action) => (i18n.exists(action.label) ? t(action.label) : action.label))
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-3 px-3 pb-6'>
      <button type='button' onClick={props.onBack} className='flex items-center gap-1 text-[13px] text-neutral-500 hover:text-neutral-900'>
        <CaretLeft size={14} />
        {t('All tasks')}
      </button>
      <div>
        <p className='text-[12px] text-neutral-400'>#{task.number}</p>
        <h3 className='text-[16px] font-semibold text-neutral-900'>{task.title ? <TranslatedText text={task.title} /> : t('Untitled task')}</h3>
        <button type='button' onClick={() => props.onOpenThread(task.thread_id)} className='mt-0.5 text-[13px] text-[#0a7cff]'>
          {t('Open the conversation')}
        </button>
      </div>

      <dl className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]'>
        <dt className='text-neutral-500'>{t('Stage')}</dt>
        <dd className='text-neutral-900'>{t(stageLabel(definition, task.stage))}</dd>
        <dt className='text-neutral-500'>{t('Requested by')}</dt>
        <dd className='text-neutral-900'>{task.requester_name}</dd>
        <dt className='text-neutral-500'>{t('Assignee')}</dt>
        <dd>
          {props.manager ? (
            <select
              className='w-full rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
              value={task.assignee_id ?? ''}
              disabled={busy}
              onChange={(event) =>
                void run(() =>
                  boxApi.edit(props.spaceId, task.thread_id, { assignee_id: event.target.value ? Number(event.target.value) : null }, task.version)
                )
              }
            >
              <option value=''>{t('Unassigned')}</option>
              {team.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.display_name || member.username}
                </option>
              ))}
            </select>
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
          <FieldRow key={field.id} field={field} value={task.fields[field.id]} editable={task.can_edit && task.fields_open !== false} busy={busy}
            onSave={(value) => run(() => boxApi.edit(props.spaceId, task.thread_id, { fields: { [field.id]: value } }, task.version))} />
        ))}
      </dl>

      {task.stage === 'draft' && (
        <div className='rounded-xl border border-violet-200 bg-violet-50 p-3 text-[13px]'>
          <p className='text-violet-900'>{t('Ebox drafted this task. Keep it to track it in the Box.')}</p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.draft(props.spaceId, task.thread_id, true))}>
              {t('Keep')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(async () => { await boxApi.draft(props.spaceId, task.thread_id, false); props.onBack() })}>
              {t('Discard')}
            </Button>
          </div>
        </div>
      )}

      {suggestion && (
        <div className='rounded-xl border border-violet-200 bg-violet-50 p-3 text-[13px]'>
          <p className='flex items-center gap-1 font-medium text-violet-900'>
            <Sparkle size={14} weight='fill' />
            {t('Ebox suggests')}
          </p>
          <ul className='mt-1 list-disc pl-5 text-violet-900'>
            {suggestedAction && <li>{t(suggestedAction)}</li>}
            {suggestion.due_date && <li>{t('Due {{date}}', { date: formatDay(suggestion.due_date) })}</li>}
            {suggestion.assignee && <li>{t('Assign to {{name}}', { name: suggestion.assignee.name })}</li>}
            {suggestion.fields && Object.entries(suggestion.fields).map(([key, value]) => (
              <li key={key}>{definition.fields.find((field) => field.id === key)?.label ?? key}: {typeof value === 'number' ? formatAmount(value) : String(value)}</li>
            ))}
          </ul>
          <p className='mt-1 text-violet-700'>
            <TranslatedText text={suggestion.reason} />
          </p>
          <p className='mt-1 text-[12px] text-violet-600'>{t('Nothing changes until a person accepts.')}</p>
          <div className='mt-2 flex flex-wrap items-center gap-2'>
            {task.can_accept === false ? (
              <span className='text-[12px] text-violet-700'>{t('Someone who can make this change accepts it.')}</span>
            ) : (
              <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, true, task.version))}>
                {t('Accept')}
              </Button>
            )}
            <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, false, task.version))}>
              {t('Dismiss')}
            </Button>
          </div>
        </div>
      )}

      {task.actions.length > 0 && (
        <div className='grid grid-cols-[minmax(0,1fr)] gap-2'>
          {needsNote && (
            <textarea
              className='min-h-16 w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0a7cff]'
              placeholder={t('Note, needed to: {{actions}}', { actions: noteFor.join(', ') })}
              value={note}
              maxLength={4000}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
          <div className='flex flex-wrap gap-2'>
            {task.actions.map((action) => (
              <Button
                key={action.id}
                size='sm'
                // The way forward is blue; rejecting or cancelling, which ask for a note, stay plain.
                variant={action.id === forward?.id ? 'primary' : 'secondary'}
                disabled={busy || (action.note && !note.trim())}
                onClick={() => void run(() => boxApi.act(props.spaceId, task.thread_id, action.id, task.version, note))}
              >
                {i18n.exists(action.label) ? t(action.label) : <TranslatedText text={action.label} />}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div>
        <h4 className='text-[13px] font-semibold text-neutral-700'>{t('History')}</h4>
        <ol className='mt-1 grid gap-1 text-[12px] text-neutral-600'>
          {task.events.map((event) => (
            <li key={event.id}>
              <span className='whitespace-nowrap text-neutral-400'>{formatTime(event.created_at)}</span>{' '}
              <span className='font-medium text-neutral-800'>{event.actor_name}</span>
              {event.via === 'agent' && <span className='text-violet-600'> ({t('via Ebox')})</span>}{' '}
              {t(definition.actions.find((action) => action.id === event.action)?.label ?? event.action)}
              {event.detail && (
                <span className='text-neutral-500'>
                  {' · '}
                  <TranslatedText text={readableDetail(event.detail, definition, t)} />
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

/**
 * A date typed or picked: it saves once the date is whole, when the field is
 * left or on Enter, so typing a year digit by digit never saves half a date.
 */
function DateInput(props: { value: string; disabled: boolean; className?: string; onSave: (value: string) => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(props.value)
  useEffect(() => setValue(props.value), [props.value])
  const save = () => {
    if (value === props.value) return
    if (value !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      toast.error(t('Enter a whole date, or pick one'))
      setValue(props.value)
      return
    }
    props.onSave(value)
  }
  return (
    <input
      type='date'
      lang={i18n.language}
      className={`rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px] ${props.className ?? ''}`}
      value={value}
      disabled={props.disabled}
      onChange={(event) => setValue(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => event.key === 'Enter' && save()}
    />
  )
}

function FieldRow(props: {
  field: BoxDefinition['fields'][number]
  value: string | number | undefined
  editable: boolean
  busy: boolean
  onSave: (value: string | number | null) => Promise<unknown>
}) {
  const shown = props.value === undefined ? '' : typeof props.value === 'number' ? formatAmount(props.value) : String(props.value)
  const [value, setValue] = useState(shown)
  useEffect(() => setValue(shown), [shown])
  // Numbers go to the server as typed: it reads "4.028.400" as four million and refuses what is unclear.
  const save = () => {
    if (value.trim() === shown) return
    void props.onSave(value.trim() === '' ? null : value.trim())
  }
  return (
    <>
      <dt className='text-neutral-500'>{props.field.label}</dt>
      <dd>
        {props.editable && props.field.type === 'date' ? (
          <DateInput value={value} disabled={props.busy} onSave={(next) => void props.onSave(next || null)} />
        ) : props.editable ? (
          <input
            type='text'
            inputMode={props.field.type === 'number' ? 'decimal' : undefined}
            className='w-full rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px] tabular-nums'
            value={value}
            disabled={props.busy}
            onChange={(event) => setValue(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => event.key === 'Enter' && save()}
          />
        ) : (
          <span className='text-neutral-900 tabular-nums'>{value || '—'}</span>
        )}
      </dd>
    </>
  )
}

/** What waits on the Space's managers: a Box definition Ebox drafted and knowledge notes to approve. */
function ManagerQueue(props: { spaceId: string; state: BoxState; onChanged: () => void }) {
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
        <div className='rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px]'>
          <p className='font-medium text-amber-900'>
            {t('New Box version {{version}} by {{name}}', { version: draft.version, name: draft.author_name })}
            {draft.via === 'agent' && ` (${t('via Ebox')})`}
          </p>
          {draft.note && (
            <p className='mt-1 text-amber-800'>
              <TranslatedText text={draft.note} />
            </p>
          )}
          <p className='mt-1 text-amber-800'>
            {t('Stages')}: <TranslatedText text={draft.definition.stages.map((stage) => stage.label).join(' → ')} />
          </p>
          <p className='text-amber-800'>
            {t('Actions')}: <TranslatedText text={draft.definition.actions.map((action) => action.label).join(', ')} />
          </p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.decide(props.spaceId, draft.version, true))}>
              {t('Publish')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.decide(props.spaceId, draft.version, false))}>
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
 * A Space's Box: the standing view of its tasks. It sits beside the Space or
 * one of its tasks; on a phone it fills the screen.
 */
export function BoxPanel(props: {
  spaceId: string
  me: Me
  /** The task open in the conversation, which the Box shows first. */
  focus: string | null
  onOpenThread: (id: string) => void
  onClose?: () => void
  onExpand?: () => void
  /** The sidebar is expanded, so the board lays its stages out as columns. */
  wide?: boolean
  /** The Space's own parts, each a tab beside the Box's. */
  sections?: (section: SpaceSectionId) => ReactNode
}) {
  const { t } = useTranslation()
  const [raw, setState] = useState<BoxState | null>(null)
  // The Box reads in each person's language: its labels and task titles, translated once and kept.
  const tr = useTranslatedMap(raw ? labelsOf(raw) : [])
  const state = raw ? localized(raw, tr) : null
  const [viewId, setViewId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(props.focus)
  const [tab, setTab] = useState<'box' | SpaceSectionId>('box')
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
  useEffect(() => {
    setSelected(props.focus)
    if (props.focus) setTab('box')
  }, [props.focus])
  // The Box stays current while it is open: other people act on tasks too.
  useEffect(() => {
    const timer = setInterval(load, 15_000)
    return () => clearInterval(timer)
  }, [load])

  const header = (
    <div className='flex items-center gap-2 px-3 pt-3 pb-2'>
      <h2 className='min-w-0 flex-1 truncate text-[15px] font-semibold text-neutral-900'>{state ? t(state.definition.title) : 'Box'}</h2>
      {props.onExpand && (
        <button type='button' aria-label={t('Expand the Box')} className='rounded-full p-1.5 text-neutral-500 hover:bg-black/[0.05]' onClick={props.onExpand}>
          <ArrowsOutSimple size={16} />
        </button>
      )}
      {props.onClose && (
        <button type='button' aria-label={t('Close the Box')} className='rounded-full p-1.5 text-neutral-500 hover:bg-black/[0.05]' onClick={props.onClose}>
          <X size={16} />
        </button>
      )}
    </div>
  )
  const tabs: { id: 'box' | SpaceSectionId; label: string }[] = [
    { id: 'box', label: t('Box') },
    { id: 'tasks', label: t('Tasks') },
    { id: 'results', label: t('Results') },
    { id: 'files', label: t('Files') },
    { id: 'people', label: t('People') },
    { id: 'about', label: t('Goal') },
  ]
  const tabRow = props.sections && (
    <div className='flex gap-0.5 overflow-x-auto border-b border-black/[0.06] px-2' role='tablist' aria-label={t('Space')}>
      {tabs.map((item) => (
        <button
          key={item.id}
          type='button'
          role='tab'
          aria-selected={tab === item.id}
          onClick={() => setTab(item.id)}
          className={`shrink-0 border-b-2 px-2.5 py-2 text-[13px] font-medium ${tab === item.id ? 'border-neutral-900 text-neutral-900' : 'border-transparent text-neutral-500 hover:text-neutral-800'}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
  if (props.sections && tab !== 'box') {
    return (
      <div className='flex h-full min-h-0 flex-col'>
        {header}
        {tabRow}
        <div className='min-h-0 flex-1 overflow-y-auto pt-3'>{props.sections(tab)}</div>
      </div>
    )
  }
  if (failed) {
    return (
      <div className='flex h-full flex-col'>
        {header}
        <p className='flex items-center gap-1 px-3 text-[13px] text-rose-600'>
          <WarningCircle size={14} />
          {t(failed)}
        </p>
      </div>
    )
  }
  if (!state) return <div className='flex h-full flex-col'>{header}</div>

  const manager = state.role === 'manager'
  const drafts = state.tasks.filter((task) => task.stage === 'draft')
  const view = state.definition.views.find((item) => item.id === viewId) ?? state.definition.views[0]!
  const tasks = select(view, state, props.me)
  return (
    <div className='flex h-full min-h-0 flex-col'>
      {header}
      {tabRow}
      <div className={`min-h-0 flex-1 overflow-y-auto ${tabRow ? 'pt-3' : ''}`}>
        {selected && state.tasks.some((task) => task.thread_id === selected) ? (
          <TaskDetail
            key={selected}
            spaceId={props.spaceId}
            threadId={selected}
            definition={state.definition}
            version={state.tasks.find((task) => task.thread_id === selected)?.version}
            manager={manager}
            viewer={state.role === 'viewer'}
            me={props.me}
            onBack={() => setSelected(null)}
            onOpenThread={props.onOpenThread}
            onChanged={load}
          />
        ) : (
          <div className='grid grid-cols-[minmax(0,1fr)] gap-3 pb-6'>
            {manager && <ManagerQueue spaceId={props.spaceId} state={state} onChanged={load} />}
            <SupersedeQueue spaceId={props.spaceId} state={state} onChanged={load} />
            {drafts.length > 0 && (
              <div className='px-3'>
                <h3 className='px-2.5 text-[12px] font-semibold tracking-wide text-violet-700 uppercase'>{t('Drafted by Ebox')}</h3>
                <ul>
                  {drafts.map((task) => (
                    <TaskRow key={task.thread_id} task={task} definition={state.definition} selected={false} onSelect={() => setSelected(task.thread_id)} />
                  ))}
                </ul>
              </div>
            )}
            <div className='flex gap-1 overflow-x-auto px-3' role='tablist'>
              {state.definition.views.map((item) => (
                <button
                  key={item.id}
                  type='button'
                  role='tab'
                  aria-selected={item.id === view.id}
                  onClick={() => setViewId(item.id)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[13px] ${item.id === view.id ? 'bg-neutral-900 text-white' : 'bg-black/[0.04] text-neutral-700 hover:bg-black/[0.07]'}`}
                >
                  {t(item.title)}
                </button>
              ))}
            </div>
            {view.type === 'overview' ? (
              <Overview state={state} me={props.me} onSelect={setSelected} />
            ) : view.type === 'calendar' ? (
              <Calendar state={state} onSelect={setSelected} />
            ) : view.type === 'stats' ? (
              <Stats state={state} view={view} />
            ) : view.type === 'files' ? (
              <FileActivity spaceId={props.spaceId} state={state} />
            ) : view.type === 'board' ? (
              <div
                className={props.wide ? 'grid gap-2 overflow-x-auto px-3' : 'grid gap-3 px-3'}
                style={props.wide ? { gridTemplateColumns: `repeat(${state.definition.stages.length}, minmax(160px, 1fr))` } : undefined}
              >
                {state.definition.stages.map((stage) => {
                  const inStage = tasks.filter((task) => task.stage === stage.id)
                  return (
                    <section key={stage.id} className={props.wide ? 'rounded-xl bg-black/[0.025] py-2' : ''}>
                      <h3 className='px-2.5 text-[12px] font-semibold text-neutral-500'>
                        {t(stage.label)} <span className='text-neutral-400'>{inStage.length}</span>
                      </h3>
                      <ul>
                        {inStage.map((task) => (
                          <TaskRow key={task.thread_id} task={task} definition={state.definition} selected={false} onSelect={() => setSelected(task.thread_id)} />
                        ))}
                      </ul>
                    </section>
                  )
                })}
              </div>
            ) : tasks.length === 0 ? (
              <p className='px-5 text-[13px] text-neutral-500'>{t('Nothing here.')}</p>
            ) : (
              <ul className='px-3'>
                {tasks.map((task) => (
                  <TaskRow key={task.thread_id} task={task} definition={state.definition} selected={false} onSelect={() => setSelected(task.thread_id)} />
                ))}
              </ul>
            )}
            <p className='px-5 text-[12px] text-neutral-400'>
              {state.version === 0 ? t('Default Box. Ask Ebox in a task to change its stages, fields, or approvals.') : t('Box version {{version}}', { version: state.version })}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
