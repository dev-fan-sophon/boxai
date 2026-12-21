import { ArrowUpRight, Check, CircleNotch, LockSimple, Prohibit, Sparkle } from '@phosphor-icons/react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api, boxApi } from '../api'
import type { BoxDefinition, BoxState, BoxTask, Me } from '../api'
import { formatAmount, formatDay } from '../format'
import { EASE, MOTION } from '../motion'
import { useTranslated } from '../translation'
import { DAY, isFinal, message, stageLabel } from './box'
import { Button } from './button'
import { isMissing, valueWords } from './field-value'
import { toast } from './liquid-glass/glass-toast'
import { SubtleNumber } from './subtle-number'
import { reduced, TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * The desk at a glance, for everyone who opens it: how much is in progress, every task as a dot
 * in its stage, colored by whether it needs anyone, and below only what waits for this reader.
 * Ebox offers the next step; a person says yes.
 */

type Health = 'late' | 'missing' | 'done' | 'ok'

const healthOf = (definition: BoxDefinition, task: BoxTask): Health =>
  isFinal(definition, task.stage) ? 'done' : task.overdue ? 'late' : task.evidence.some((item) => !item.filled) ? 'missing' : 'ok'

const TONE: Record<Health, string> = { late: 'bg-rose-500', missing: 'bg-amber-500', done: 'bg-emerald-500', ok: 'bg-neutral-300' }
const URGENCY: Record<Health, number> = { late: 0, missing: 1, ok: 2, done: 3 }
/** Dots a stage shows before the rest become a number. */
const DOTS = 14

const daysLate = (task: BoxTask) => (task.due_at === null ? 0 : Math.max(1, Math.ceil((Date.now() - task.due_at) / DAY)))
const missingOf = (task: BoxTask) => task.evidence.filter((item) => !item.filled).map((item) => item.label)

/** The amount a rule of the task's stage compares, with the limit it compares it to. */
function limitOf(definition: BoxDefinition, task: BoxTask): { label: string; value: number; limit: number } | undefined {
  for (const action of definition.actions) {
    const rule = action.if
    if (!rule || !('value' in rule) || !action.from.includes(task.stage)) continue
    const value = task.fields[rule.field]
    if (typeof value === 'number') return { label: definition.fields.find((field) => field.id === rule.field)?.label ?? rule.field, value, limit: rule.value }
  }
  return undefined
}

/** What Ebox's suggestion would fill in, in the reader's words; "still unknown" fills nothing and is left out. */
function changesOf(definition: BoxDefinition, task: BoxTask, t: (key: string) => string): { label: string; value: string }[] {
  const suggestion = task.suggestion
  if (!suggestion) return []
  const fields = Object.entries(suggestion.fields ?? {}).flatMap(([id, value]) => {
    const field = definition.fields.find((item) => item.id === id)
    const words = valueWords(field, value, t)
    return (isMissing(value) && value.missing === 'unknown') || !words || JSON.stringify(task.fields[id]) === JSON.stringify(value) ? [] : [{ label: field?.label ?? id, value: words }]
  })
  return [
    ...(suggestion.due_date && suggestion.due_date !== task.due_date ? [{ label: t('Due'), value: formatDay(suggestion.due_date) }] : []),
    ...(suggestion.assignee && suggestion.assignee.id !== task.assignee_id ? [{ label: t('Assignee'), value: suggestion.assignee.name }] : []),
    ...fields,
  ]
}

function Changes(props: { items: { label: string; value: string }[] }) {
  return (
    <ul className='flex flex-wrap gap-1.5 text-[12px] empty:hidden'>
      {props.items.map((item) => (
        <li key={item.label} className='inline-flex max-w-full items-baseline gap-1.5 rounded-md bg-violet-50 px-2 py-1 text-violet-900'>
          <span className='shrink-0 text-violet-600'>{item.label}</span>
          <span className='min-w-0 font-medium [overflow-wrap:anywhere]'>{item.value}</span>
        </li>
      ))}
    </ul>
  )
}

const LATER = 'ebox-ask-later'
const laterKey = (task: BoxTask) => `${task.thread_id}:${missingOf(task).join()}`
function askLater(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LATER) ?? '[]')
    return Array.isArray(stored) ? stored.map(String) : []
  } catch {
    return []
  }
}

export function DeskBrief(props: {
  spaceId: string
  state: BoxState
  me: Me
  model: string
  /** Tasks the reader can move forward. */
  yours: BoxTask[]
  /** Tasks Ebox is working in right now. */
  running: Set<string>
  amount?: { id: string; label: string }
  stage: string | null
  onStage: (stage: string | null) => void
  onOpen: (threadId: string) => void
  onOpenThread: (threadId: string) => void
  onShowYours: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { definition } = props.state
  const [picked, setPicked] = useState<string | null>(null)
  const [later, setLater] = useState(askLater)
  // A member sees their own work here: what they asked for, handle, or can move. Managers and viewers see the whole desk.
  const own = props.state.role === 'member'
  const tasks = props.state.tasks.filter(
    (task) => task.stage !== 'draft' && (!own || task.requester_id === props.me.id || task.assignee_id === props.me.id || props.yours.includes(task))
  )
  const open = tasks.filter((task) => !isFinal(definition, task.stage))
  const late = open.filter((task) => task.overdue).length
  const missing = open.filter((task) => missingOf(task).length > 0)
  const done = definition.stages.find((stage) => stage.final)
  // The way through, then where finished work ends up; a stage such as "rejected" is counted at the side.
  const path = [...definition.stages.filter((stage) => !stage.final), ...(done ? [done] : [])]
  const aside = definition.stages.filter((stage) => stage.final && stage.id !== done?.id)
  const chosen = tasks.find((task) => task.thread_id === picked)

  const manager = props.state.role === 'manager'
  const writer = props.state.role !== 'viewer'
  // Details Ebox read out of a reply or a file, waiting for someone who may fill them in.
  const prepared = open.filter((task) => task.can_accept && !props.yours.includes(task) && changesOf(definition, task, t).length > 0)
  const offers = [
    ...prepared,
    ...missing
      .filter((task) => !prepared.includes(task))
      .filter((task) => task.asks.id === props.me.id || ((manager || task.requester_id === props.me.id) && (task.asked_at !== null || !later.includes(laterKey(task)))))
      // What is the reader's own to supply first, then what Ebox could ask about, then what it already asked.
      .sort((a, b) => Number(b.asks.id === props.me.id) - Number(a.asks.id === props.me.id) || Number(a.asked_at !== null) - Number(b.asked_at !== null)),
  ]

  const facts = [
    { count: props.yours.length, label: '{{count}} waiting for you', dot: 'bg-[#0a7cff]' },
    { count: missing.length, label: '{{count}} missing information', dot: TONE.missing },
    { count: late, label: '{{count}} late', dot: TONE.late },
  ].filter((fact) => fact.count > 0)

  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-4 md:gap-5'>
      <section className='rounded-[20px] border border-ink/[0.06] bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'>
        <div className='flex flex-wrap items-baseline gap-x-4 gap-y-1.5' aria-live='polite'>
          <h2 className='text-[20px] leading-snug font-semibold tracking-[-0.02em] text-neutral-950'>
            {open.length === 0 ? t(own ? 'Nothing of yours in progress' : 'Nothing in progress') : t(own ? '{{count}} of yours in progress' : '{{count}} in progress', { count: open.length })}
          </h2>
          {facts.map((fact) => (
            <span key={fact.label} className='flex items-center gap-1.5 text-[13px] text-neutral-600'>
              <span className={`size-2 rounded-full ${fact.dot}`} />
              {t(fact.label, { count: fact.count })}
            </span>
          ))}
          {open.length > 0 && facts.length === 0 && <span className='text-[13px] text-neutral-500'>{t('All on track')}</span>}
        </div>

        <LayoutGroup>
          {/* A row per stage on a phone, where five columns would cut every stage's name; columns from a tablet up. */}
          <ol className='mt-4 grid gap-1.5 md:auto-cols-fr md:grid-flow-col'>
            {path.map((stage) => {
              const here = tasks
                .filter((task) => task.stage === stage.id)
                .sort((a, b) => URGENCY[healthOf(definition, a)] - URGENCY[healthOf(definition, b)] || (stage.final ? b.updated_at - a.updated_at : a.number - b.number))
              const sum = props.amount ? here.reduce((total, task) => total + (Number(task.fields[props.amount!.id]) || 0), 0) : 0
              const active = props.stage === stage.id
              return (
                <li key={stage.id} className='flex min-w-0 items-center gap-1.5 md:flex-col md:items-stretch'>
                  <button
                    type='button'
                    aria-pressed={active}
                    title={t(stage.label)}
                    onClick={() => props.onStage(active ? null : stage.id)}
                    className={`t-press w-[7.5rem] shrink-0 rounded-lg px-1.5 py-1 text-left md:w-auto ${active ? 'bg-neutral-900 text-surface' : 'text-neutral-500 [@media(hover:hover)]:hover:bg-neutral-100'}`}
                  >
                    <span className='flex items-baseline justify-between gap-1.5 text-[12px] font-medium md:justify-start'>
                      <span className='truncate'>{t(stage.label)}</span>
                      <SubtleNumber value={here.length} className={active ? '' : 'text-neutral-900'} />
                    </span>
                    {/* Every stage keeps the line, so the rows of dots start level. */}
                    {props.amount && (
                      <span className={`hidden truncate text-[11px] tabular-nums opacity-70 md:block ${sum > 0 ? '' : 'invisible'}`} aria-hidden={sum === 0}>
                        <SubtleNumber value={sum} format={formatAmount} />
                      </span>
                    )}
                  </button>
                  <div className='flex min-h-8 min-w-0 flex-1 flex-wrap content-start rounded-xl bg-neutral-50 p-1 md:min-h-11'>
                    {here.slice(0, DOTS).map((task) => {
                      const health = healthOf(definition, task)
                      const yours = props.yours.includes(task)
                      return (
                        <motion.button
                          key={task.thread_id}
                          type='button'
                          layoutId={reduced() ? undefined : `dot-${task.thread_id}`}
                          transition={{ duration: MOTION.slide, ease: EASE.smooth }}
                          aria-pressed={picked === task.thread_id}
                          aria-label={`#${task.number} ${task.title}`}
                          title={`#${task.number} ${task.title}`}
                          onClick={() => setPicked(picked === task.thread_id ? null : task.thread_id)}
                          className={`flex size-6 items-center justify-center rounded-full outline-offset-1 focus-visible:outline-2 focus-visible:outline-[#0a7cff] ${picked === task.thread_id ? 'bg-ink/[0.1]' : '[@media(hover:hover)]:hover:bg-ink/[0.06]'}`}
                        >
                          <span
                            className={`size-3 rounded-full ${TONE[health]} ${yours ? 'ring-2 ring-[#0a7cff] ring-offset-1 ring-offset-neutral-50' : ''} ${props.running.has(task.thread_id) ? 'box-live' : ''}`}
                          />
                        </motion.button>
                      )
                    })}
                    {here.length > DOTS && (
                      <button type='button' onClick={() => props.onStage(stage.id)} className='h-6 rounded-full px-1.5 text-[11px] font-medium text-neutral-500 tabular-nums [@media(hover:hover)]:hover:bg-ink/[0.06]'>
                        +{here.length - DOTS}
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </LayoutGroup>

        <div className='mt-3 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]'>
          {chosen ? (
            <button
              type='button'
              key={chosen.thread_id}
              onClick={() => props.onOpen(chosen.thread_id)}
              className='box-reveal flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg text-left [@media(hover:hover)]:hover:underline'
            >
              <span className='text-neutral-400 tabular-nums'>#{chosen.number}</span>
              <span className='min-w-0 font-medium text-neutral-900 [overflow-wrap:anywhere]'>{chosen.title || t('Untitled task')}</span>
              <span className='text-neutral-500'>
                {chosen.requester_name} · {t(stageLabel(definition, chosen.stage))}
              </span>
              <Standing task={chosen} health={healthOf(definition, chosen)} />
              <ArrowUpRight size={13} className='shrink-0 text-neutral-400' />
            </button>
          ) : (
            tasks.length > 0 && <span className='text-[12px] text-neutral-400'>{t('Tap a dot to see how that task stands.')}</span>
          )}
          <span className='flex-1' />
          {aside.map((stage) => {
            const count = tasks.filter((task) => task.stage === stage.id).length
            if (count === 0) return null
            return (
              <button
                key={stage.id}
                type='button'
                aria-pressed={props.stage === stage.id}
                onClick={() => props.onStage(props.stage === stage.id ? null : stage.id)}
                className={`t-press rounded-full px-2.5 py-0.5 text-[12px] font-medium tabular-nums ${props.stage === stage.id ? 'bg-neutral-900 text-surface' : 'bg-neutral-100 text-neutral-500 [@media(hover:hover)]:hover:bg-neutral-200'}`}
              >
                {t(stage.label)} <SubtleNumber value={count} />
              </button>
            )
          })}
        </div>
      </section>

      {(props.yours.length > 0 || offers.length > 0) && (
        <div className='grid grid-cols-[minmax(0,1fr)] items-start gap-4 md:grid-cols-2 md:gap-5'>
          {props.yours.length > 0 && (
            <Lane title={t('Waiting for you')} count={props.yours.length}>
              <AnimatePresence initial={false}>
                {props.yours.slice(0, 3).map((task) => (
                  <TrackerRow as='div' key={task.thread_id}>
                    <Decision
                      spaceId={props.spaceId}
                      task={task}
                      definition={definition}
                      model={props.model}
                      working={props.running.has(task.thread_id)}
                      onOpen={() => props.onOpen(task.thread_id)}
                      onOpenThread={() => props.onOpenThread(task.thread_id)}
                      onChanged={props.onChanged}
                    />
                  </TrackerRow>
                ))}
              </AnimatePresence>
              {props.yours.length > 3 && (
                <button type='button' onClick={props.onShowYours} className='justify-self-start px-1 text-[12px] font-medium text-[#0a6be0] hover:underline'>
                  {t('{{count}} more', { count: props.yours.length - 3 })}
                </button>
              )}
            </Lane>
          )}
          {offers.length > 0 && (
            <Lane title={t('From Ebox')}>
              <AnimatePresence initial={false}>
                {offers.slice(0, 3).map((task) => (
                  <TrackerRow as='div' key={task.thread_id}>
                    <Offer
                      spaceId={props.spaceId}
                      task={task}
                      prepared={prepared.includes(task) ? changesOf(definition, task, t) : []}
                      mine={task.asks.id === props.me.id}
                      canAsk={writer}
                      model={props.model}
                      onOpenThread={() => props.onOpenThread(task.thread_id)}
                      onLater={() => {
                        const next = [...later, laterKey(task)].slice(-200)
                        localStorage.setItem(LATER, JSON.stringify(next))
                        setLater(next)
                      }}
                      onChanged={props.onChanged}
                    />
                  </TrackerRow>
                ))}
              </AnimatePresence>
            </Lane>
          )}
        </div>
      )}
    </div>
  )
}

function Lane(props: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className='grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2'>
      <h3 className='flex items-baseline gap-2 px-1 text-[13px] font-semibold text-neutral-900'>
        {props.title}
        {props.count !== undefined && <SubtleNumber value={props.count} className='text-[12px] font-normal text-neutral-400' />}
      </h3>
      {props.children}
    </section>
  )
}

/** How one task stands, in a few words. */
function Standing(props: { task: BoxTask; health: Health }) {
  const { t } = useTranslation()
  const lacks = missingOf(props.task)
  if (props.health === 'done') return null
  return (
    <>
      {props.task.overdue && <span className='text-rose-600'>{t('{{count}} days late', { count: daysLate(props.task) })}</span>}
      {lacks.length > 0 && <span className='text-amber-700'>{t('Missing: {{fields}}', { fields: lacks.join(', ') })}</span>}
      {props.health === 'ok' && <span className='text-neutral-500'>{t('On track')}</span>}
    </>
  )
}

const CARD = 'grid grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl border border-ink/[0.06] bg-surface p-4 text-[13px] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'

/** One task that waits for the reader: the facts the decision rests on, what Ebox suggests, and the answer in one press. */
function Decision(props: { spaceId: string; task: BoxTask; definition: BoxDefinition; model: string; working: boolean; onOpen: () => void; onOpenThread: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { task, definition } = props
  const [busy, setBusy] = useState(false)
  const [noting, setNoting] = useState<string | null>(null)
  const [note, setNote] = useState('')
  // After the reader asks Ebox: it is looking, then it has answered, with a suggestion on the task or in the conversation.
  const [asked, setAsked] = useState<'no' | 'looking' | 'answered'>('no')
  const suggestion = task.suggestion
  // Ebox's suggested step, when the reader may take it themselves.
  const suggested = suggestion?.action && task.can_accept && !task.accepts_changes_only ? task.actions.find((action) => action.id === suggestion.action) : undefined
  const reason = useTranslated(suggestion?.reason ?? '', !suggestion)
  const forward = suggested ?? task.actions.find((action) => !action.note && action.missing.length === 0)
  const limit = limitOf(definition, task)
  const prepared = task.can_accept ? changesOf(definition, task, t) : []
  const working = props.working || asked === 'looking'
  useEffect(() => {
    if (asked !== 'looking') return
    // The page learns that Ebox is at work when it next reloads; from then on its own state says so.
    if (props.working) return setAsked('answered')
    const timer = setTimeout(() => setAsked('answered'), 30_000)
    return () => clearTimeout(timer)
  }, [asked, props.working])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      setNoting(null)
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const take = (action: BoxTask['actions'][number]) => {
    const viaEbox = action.id === suggested?.id
    // A step that needs a reason shows it first: Ebox's own when it suggested the step, else an empty box.
    if (action.note && noting !== action.id) {
      setNote(viaEbox ? reason.text : '')
      return setNoting(action.id)
    }
    // The reader sees Ebox's reason in their language; left as it is, the task keeps it as Ebox wrote it for the requester.
    const own = viaEbox && note === reason.text ? undefined : note
    void run(() => (viaEbox ? boxApi.suggestion(props.spaceId, task.thread_id, true, task.version, own) : boxApi.act(props.spaceId, task.thread_id, action.id, task.version, note)))
  }
  const scale = limit ? Math.max(limit.value, limit.limit) * 1.2 : 1

  return (
    <article className={CARD}>
      <button type='button' onClick={props.onOpen} className='flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left [@media(hover:hover)]:hover:underline'>
        <span className='text-neutral-400 tabular-nums'>#{task.number}</span>
        <span className='min-w-0 text-[14px] font-medium text-neutral-900 [overflow-wrap:anywhere]'>{task.title || t('Untitled task')}</span>
        <span className='ml-auto text-[12px] text-neutral-500'>{task.requester_name}</span>
      </button>

      <dl className='grid grid-cols-[minmax(3.5rem,auto)_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-[12px] empty:hidden'>
        {limit && (
          <>
            <dt className='truncate text-neutral-500'>{limit.label}</dt>
            <dd>
              <span className='relative block h-1.5 rounded-full bg-neutral-100' aria-hidden>
                <span className='box-bar absolute inset-y-0 left-0 rounded-full bg-[#0a7cff]' style={{ width: `${(Math.min(limit.value, limit.limit) / scale) * 100}%` }} />
                {limit.value > limit.limit && (
                  <span className='box-bar absolute inset-y-0 rounded-r-full bg-rose-500' style={{ left: `${(limit.limit / scale) * 100}%`, width: `${((limit.value - limit.limit) / scale) * 100}%` }} />
                )}
                <span className='absolute -inset-y-1 w-px bg-neutral-900' style={{ left: `${(limit.limit / scale) * 100}%` }} />
              </span>
              <span className='mt-1.5 flex flex-wrap gap-x-2 tabular-nums'>
                <span className={`font-medium ${limit.value > limit.limit ? 'text-rose-600' : 'text-neutral-900'}`}>{formatAmount(limit.value)}</span>
                <span className='text-neutral-500'>{t('Limit {{amount}}', { amount: formatAmount(limit.limit) })}</span>
              </span>
            </dd>
          </>
        )}
        {task.evidence.length > 0 && (
          <>
            <dt className='truncate text-neutral-500'>{t('Needs')}</dt>
            <dd className='flex flex-wrap gap-1.5'>
              {task.evidence.map((item) => (
                <span
                  key={item.label}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${item.filled ? 'bg-neutral-100 text-neutral-700' : 'border border-dashed border-amber-400 text-amber-700'}`}
                >
                  {item.filled && (item.na ? <Prohibit size={11} weight='bold' className='text-neutral-400' /> : <Check size={11} weight='bold' className='text-emerald-600' />)}
                  {item.label}
                  {item.na && <span className='text-neutral-500'>{t('Not applicable')}</span>}
                </span>
              ))}
            </dd>
          </>
        )}
        {task.overdue && (
          <>
            <dt className='truncate text-neutral-500'>{t('Due')}</dt>
            <dd className='flex items-center gap-1.5 text-rose-600'>
              <span className='size-1.5 rounded-full bg-rose-500' />
              {t('{{count}} days late', { count: daysLate(task) })}
            </dd>
          </>
        )}
      </dl>

      {suggestion && (
        <p className='flex gap-2 leading-relaxed text-neutral-700'>
          <Sparkle size={15} weight='fill' className='mt-0.5 shrink-0 text-violet-500' />
          <span className='min-w-0'>
            <span className='font-medium text-violet-800'>{suggested ? `${t('Ebox suggests')}: ${t(suggested.label)}` : t('Ebox suggests')}</span>{' '}
            {/* While the reader confirms Ebox's reason, the box below holds it; saying it twice only adds text. */}
            {noting !== suggested?.id && <TranslatedText text={suggestion.reason} />}
          </span>
        </p>
      )}

      <Changes items={prepared} />

      {noting && (
        <div className='box-reveal grid gap-1.5'>
          {noting === suggested?.id && <span className='text-[12px] text-neutral-500'>{t('Ebox prepared this reason. Confirm it or change it.')}</span>}
          <textarea
            autoFocus
            aria-label={t('Reason')}
            className='field-sizing-content min-h-16 w-full resize-none rounded-xl border border-ink/[0.1] bg-surface px-3 py-2 text-[13px] text-neutral-900 outline-none focus:border-[#0a7cff]'
            value={note}
            maxLength={4000}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setNoting(null)}
          />
        </div>
      )}

      <div className='flex flex-wrap items-center gap-2'>
        {noting ? (
          <>
            <Button size='sm' variant='primary' disabled={busy || !note.trim()} onClick={() => take(task.actions.find((action) => action.id === noting)!)}>
              {t('Confirm: {{action}}', { action: t(task.actions.find((action) => action.id === noting)?.label ?? '') })}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => setNoting(null)}>
              {t('Cancel')}
            </Button>
          </>
        ) : (
          task.actions.map((action) => (
            <Button
              key={action.id}
              size='sm'
              variant={action.id === forward?.id ? 'primary' : 'secondary'}
              disabled={busy || action.missing.length > 0}
              title={action.missing.length > 0 ? t('Missing: {{fields}}', { fields: action.missing.join(', ') }) : undefined}
              onClick={() => take(action)}
            >
              {action.missing.length > 0 && <LockSimple size={12} weight='bold' className='mr-1' />}
              {t(action.label)}
            </Button>
          ))
        )}
        {!noting && !suggested && prepared.length > 0 && (
          <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, true, task.version))}>
            {t('Fill in')}
          </Button>
        )}
        {!noting && !suggestion && asked === 'answered' && !working && (
          // Ebox answered without a step to take, such as "wait for the quote": the answer is in the conversation.
          <button type='button' onClick={props.onOpenThread} className='ml-auto flex items-center gap-1 text-[12px] font-medium text-violet-700 hover:underline'>
            <Sparkle size={13} weight='fill' />
            {t('Read Ebox’s answer')}
            <ArrowUpRight size={12} />
          </button>
        )}
        {!noting && !suggestion && (asked !== 'answered' || working) && (
          <button
            type='button'
            disabled={working || !props.model}
            onClick={() => {
              setAsked('looking')
              api.send(task.thread_id, t('@Ebox check #{{number}} against our rules, then suggest the next step on the task itself so I can confirm it from here. Give a reason of one or two sentences that the requester can read. Keep your reply in this conversation to a sentence or two.', { number: task.number }), [], props.model).then(props.onChanged, (error: unknown) => {
                setAsked('no')
                toast.error(t(message(error)))
              })
            }}
            className='ml-auto flex items-center gap-1 text-[12px] font-medium text-violet-700 enabled:hover:underline disabled:text-neutral-500'
          >
            {working ? <CircleNotch size={13} className='t-spinner animate-spin' /> : <Sparkle size={13} weight='fill' />}
            {working ? t('Ebox is looking…') : t('What does Ebox think?')}
          </button>
        )}
      </div>
    </article>
  )
}

/** Ebox's offer on a task that lacks something: to ask the person who knows, or, to that person, to take it from them. */
function Offer(props: { spaceId: string; task: BoxTask; prepared: { label: string; value: string }[]; mine: boolean; canAsk: boolean; model: string; onOpenThread: () => void; onLater: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { task } = props
  const [busy, setBusy] = useState(false)
  const fields = missingOf(task).join(', ')
  const ask = async () => {
    setBusy(true)
    try {
      await boxApi.ask(props.spaceId, task.thread_id, t('@Ebox #{{number}} still needs {{fields}}. Tell {{name}} here exactly what to send, and fill it in when they answer.', { name: task.asks.name, number: task.number, fields }), props.model)
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const decide = async (accept: boolean) => {
    setBusy(true)
    try {
      await boxApi.suggestion(props.spaceId, task.thread_id, accept, task.version)
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  if (props.prepared.length > 0) {
    return (
      <article className={CARD}>
        <p className='flex gap-2 leading-relaxed text-neutral-800'>
          <Sparkle size={15} weight='fill' className='mt-0.5 shrink-0 text-violet-500' />
          <span className='min-w-0 [overflow-wrap:anywhere]'>{t('I prepared these for #{{number}}. Confirm and I’ll fill them in.', { number: task.number })}</span>
        </p>
        <Changes items={props.prepared} />
        <p className='text-[12px] leading-relaxed text-neutral-500'>
          <TranslatedText text={task.suggestion!.reason} />
        </p>
        <div className='flex flex-wrap gap-2'>
          <Button size='sm' variant='primary' disabled={busy} onClick={() => void decide(true)}>
            {t('Fill in')}
          </Button>
          <Button size='sm' disabled={busy} onClick={() => void decide(false)}>
            {t('Not now')}
          </Button>
        </div>
      </article>
    )
  }
  return (
    <article className={CARD}>
      <p className='flex gap-2 leading-relaxed text-neutral-800'>
        <Sparkle size={15} weight='fill' className='mt-0.5 shrink-0 text-violet-500' />
        <span className='min-w-0 [overflow-wrap:anywhere]'>
          {props.mine
            ? t('#{{number}} still needs {{fields}}. Send me what you have and I’ll fill in the rest.', { number: task.number, fields })
            : task.asked_at !== null
              ? t('I asked {{name}} what #{{number}} still needs ({{fields}}) and am waiting for the reply.', { name: task.asks.name, number: task.number, fields })
              : t('#{{number}} still needs {{fields}}. Shall I ask {{name}}?', { number: task.number, fields, name: task.asks.name })}
        </span>
      </p>
      {props.mine ? (
        <div>
          <Button size='sm' variant='primary' onClick={props.onOpenThread}>
            {t('Send to Ebox')}
          </Button>
        </div>
      ) : (
        task.asked_at === null &&
        props.canAsk && (
          <div className='flex flex-wrap gap-2'>
            <Button size='sm' variant='primary' disabled={busy || !props.model} onClick={() => void ask()}>
              {t('Yes, ask')}
            </Button>
            <Button size='sm' disabled={busy} onClick={props.onLater}>
              {t('Not now')}
            </Button>
          </div>
        )
      )}
    </article>
  )
}
