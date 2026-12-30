import { ArrowUpRight, CaretLeft, CaretRight, Check, CircleNotch, LockSimple, Prohibit, Sparkle } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api, boxApi } from '../api'
import type { BoxDefinition, BoxState, BoxTask, Me, RecordImport, Repeat, Rhythm } from '../api'
import { officeApi } from '../api-office'
import { payrollApi } from '../api-payroll'
import type { PayrollBatch, SpacePayslip } from '../api-payroll'
import { formatAmount, formatDay } from '../format'
import { useTranslated } from '../translation'
import { DAY, isFinal, ManagerQueue, message, noteDraft, SupersedeQueue } from './box'
import { Button } from './button'
import { isMissing, valueWords } from './field-value'
import { toast } from './liquid-glass/glass-toast'
import { SlipGap, unsettled } from './payslip'
import { SubtleNumber } from './subtle-number'
import { TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * What waits for this reader, one thing at a time and the most urgent first. Ebox has prepared it;
 * the person answers in one press and can take the answer back for ten seconds.
 */

/** How long a step can be undone. Nobody else hears of it until then. */
const HOLD = 10_000

/** `key` is the task or payslip answered; `to` is the stage a task moves to, shown at once. */
export type Step = { key: string; title: string; label: string; to?: string; run: () => Promise<unknown> }
export type HeldStep = Omit<Step, 'run'> & { sending: boolean }

/** Keeps a step back for ten seconds, then sends it; leaving the page or taking another step sends it at once. */
export function useHeldStep(onSettled: () => Promise<void>) {
  const { t } = useTranslation()
  const [shown, setShown] = useState<HeldStep | null>(null)
  const held = useRef<{ step: Step; timer: number } | null>(null)
  const settled = useRef(onSettled)
  settled.current = onSettled

  const send = useCallback(() => {
    const current = held.current
    if (!current) return
    held.current = null
    window.clearTimeout(current.timer)
    const same = (value: HeldStep | null) => value?.key === current.step.key
    setShown((value) => (value && same(value) ? { ...value, sending: true } : value))
    void current.step
      .run()
      .catch((error: unknown) => toast.error(t(message(error))))
      .then(() => settled.current())
      .finally(() => setShown((value) => (same(value) ? null : value)))
  }, [t])

  const take = useCallback(
    (step: Step) => {
      send()
      held.current = { step, timer: window.setTimeout(send, HOLD) }
      setShown({ key: step.key, title: step.title, label: step.label, to: step.to, sending: false })
    },
    [send]
  )
  const undo = useCallback(() => {
    if (!held.current) return
    window.clearTimeout(held.current.timer)
    held.current = null
    setShown(null)
  }, [])

  useEffect(() => {
    // A phone may drop a hidden page without another word, so the step goes out as soon as the page is hidden.
    const onHide = () => document.visibilityState === 'hidden' && send()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', send)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', send)
      send()
    }
  }, [send])
  return { held: shown, take, undo }
}

/**
 * Whether a step moves the task on: to a later open stage, or to the one that means done.
 * Cancelling, rejecting, and sending back are open to many and wait on nobody.
 */
function movesOn(definition: BoxDefinition, task: BoxTask, id: string): boolean {
  const action = definition.actions.find((item) => item.id === id)
  if (!action) return false
  const at = (stage: string) => definition.stages.findIndex((item) => item.id === stage)
  const done = definition.stages.find((stage) => stage.final)?.id
  return action.to === done || (!isFinal(definition, action.to) && at(action.to) > at(task.stage))
}

/** Whether the reader can move the task on now, with everything the step needs in place. */
export const yourTurn = (definition: BoxDefinition, task: BoxTask): boolean =>
  !isFinal(definition, task.stage) && task.actions.some((action) => action.missing.length === 0 && movesOn(definition, task, action.id))

/** The amount a rule of the task's stage compares, with the limit it compares it to. */
export function limitOf(definition: BoxDefinition, task: BoxTask): { label: string; value: number; limit: number } | undefined {
  for (const action of definition.actions) {
    const rule = action.if
    if (!rule || !('value' in rule) || !action.from.includes(task.stage)) continue
    const value = task.fields[rule.field]
    if (typeof value === 'number') return { label: definition.fields.find((field) => field.id === rule.field)?.label ?? rule.field, value, limit: rule.value }
  }
  return undefined
}

const daysLate = (task: BoxTask) => (task.due_at === null ? 0 : Math.max(1, Math.ceil((Date.now() - task.due_at) / DAY)))
const missingOf = (task: BoxTask) => task.evidence.filter((item) => !item.filled).map((item) => item.label)

type Change = { label: string; value: string }
/** What Ebox's suggestion would fill in, in the reader's words; "still unknown" fills nothing and is left out. */
function changesOf(definition: BoxDefinition, task: BoxTask, t: (key: string) => string): Change[] {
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

function Changes(props: { items: Change[] }) {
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

/** A question, the facts under it, and the answers beside it; on a phone the answers span the card. */
function Ask(props: { title: ReactNode; onOpen?: () => void; children?: ReactNode; actions: ReactNode }) {
  return (
    <div className='grid items-center gap-x-6 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto]'>
      <div className='grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 text-[13px] text-neutral-600'>
        <h3 className='text-[17px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950 [overflow-wrap:anywhere]'>
          {props.onOpen ? (
            <button type='button' onClick={props.onOpen} className='rounded-lg text-left [@media(hover:hover)]:hover:underline'>
              {props.title}
            </button>
          ) : (
            props.title
          )}
        </h3>
        {props.children}
      </div>
      <div className='flex flex-wrap items-center gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1 md:max-w-80 md:justify-end'>{props.actions}</div>
    </div>
  )
}

export function DeskQueue(props: {
  spaceId: string
  state: BoxState
  me: Me
  model: string
  tasks: BoxTask[]
  yours: Set<string>
  /** Tasks Ebox is working in right now. */
  running: Set<string>
  payroll?: { proposed: PayrollBatch[]; slips: SpacePayslip[] }
  held: HeldStep | null
  onCount: (count: number) => void
  onTake: (step: Step) => void
  onUndo: () => void
  onOpen: (threadId: string) => void
  onOpenThread: (threadId: string) => void
  onOpenRecord: (id: string) => void
  onOpenSlip: (id: string) => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { state } = props
  const { definition } = state
  const [later, setLater] = useState(askLater)
  const [at, setAt] = useState(0)
  const manager = state.role === 'manager'
  const writer = state.role !== 'viewer'
  const open = props.tasks.filter((task) => !isFinal(definition, task.stage) && task.thread_id !== props.held?.key)
  const changed = props.onChanged

  const mine = open
    .filter((task) => props.yours.has(task.thread_id))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due_at ?? Infinity) - (b.due_at ?? Infinity) || a.number - b.number)
  // Details Ebox read out of a reply or a file, waiting for someone who may fill them in.
  const prepared = open.filter((task) => task.can_accept && !props.yours.has(task.thread_id) && changesOf(definition, task, t).length > 0)
  const lacking = open
    .filter((task) => !prepared.includes(task) && !props.yours.has(task.thread_id) && missingOf(task).length > 0)
    .filter((task) => task.asks.id === props.me.id || (task.asked_at === null && writer && (manager || task.requester_id === props.me.id) && !later.includes(laterKey(task))))
    .sort((a, b) => Number(b.asks.id === props.me.id) - Number(a.asks.id === props.me.id))
  const readings = writer ? state.records.filter((record) => record.state === 'draft' || Object.keys(record.proposed ?? {}).length > 0) : []

  const items: { key: string; body: ReactNode }[] = [
    ...(props.payroll?.proposed ?? []).map((batch) => ({ key: `import:${batch.id}`, body: <ImportAsk batch={batch} onChanged={changed} /> })),
    ...(manager ? state.imports.map((item) => ({ key: `records:${item.id}`, body: <RecordsAsk spaceId={props.spaceId} definition={definition} item={item} onChanged={changed} /> })) : []),
    ...(manager ? state.repeats.filter((item) => item.state === 'proposed').map((item) => ({ key: `repeat:${item.id}`, body: <RepeatAsk spaceId={props.spaceId} repeat={item} onChanged={changed} /> })) : []),
    ...(props.payroll?.slips ?? [])
      .filter((slip) => unsettled(slip) && slip.id !== props.held?.key)
      .map((slip) => ({ key: `slip:${slip.id}`, body: <SlipAsk slip={slip} onOpen={() => props.onOpenSlip(slip.id)} onTake={props.onTake} /> })),
    ...mine.map((task) => ({
      key: task.thread_id,
      body: (
        <Decision
          spaceId={props.spaceId}
          task={task}
          definition={definition}
          model={props.model}
          working={props.running.has(task.thread_id)}
          onTake={props.onTake}
          onOpen={() => props.onOpen(task.thread_id)}
          onOpenThread={() => props.onOpenThread(task.thread_id)}
          onChanged={changed}
        />
      ),
    })),
    ...state.tasks
      .filter((task) => task.stage === 'draft')
      .map((task) => ({ key: task.thread_id, body: <DraftAsk spaceId={props.spaceId} task={task} onOpen={() => props.onOpen(task.thread_id)} onChanged={changed} /> })),
    ...prepared.map((task) => ({
      key: `fill:${task.thread_id}`,
      body: <PreparedAsk spaceId={props.spaceId} task={task} changes={changesOf(definition, task, t)} onOpen={() => props.onOpen(task.thread_id)} onChanged={changed} />,
    })),
    ...readings.map((record) => ({
      key: `record:${record.id}`,
      body: (
        <Ask
          title={t('Is what Ebox read about “{{title}}” right?', { title: record.title || t('Untitled') })}
          actions={
            <Button variant='primary' onClick={() => props.onOpenRecord(record.id)}>
              {t('Check it')}
            </Button>
          }
        >
          <Changes
            items={Object.entries(record.proposed ?? {})
              .slice(0, 4)
              .flatMap(([id, value]) => {
                const field = definition.records?.fields.find((item) => item.id === id)
                const words = valueWords(field, value, t)
                return words ? [{ label: field?.label ?? id, value: words }] : []
              })}
          />
        </Ask>
      ),
    })),
    ...state.supersessions.map((item) => ({ key: `replace:${item.id}`, body: <SupersedeQueue spaceId={props.spaceId} state={{ ...state, supersessions: [item] }} onChanged={changed} /> })),
    ...(manager && state.draft ? [{ key: 'draft', body: <ManagerQueue spaceId={props.spaceId} state={{ ...state, knowledge: [] }} onChanged={changed} /> }] : []),
    ...(manager ? state.knowledge.map((note) => ({ key: `note:${note.id}`, body: <ManagerQueue spaceId={props.spaceId} state={{ ...state, draft: null, knowledge: [note] }} onChanged={changed} /> })) : []),
    ...lacking.map((task) => ({
      key: `ask:${task.thread_id}`,
      body: (
        <MissingAsk
          spaceId={props.spaceId}
          task={task}
          mine={task.asks.id === props.me.id}
          model={props.model}
          onOpenThread={() => props.onOpenThread(task.thread_id)}
          onLater={() => {
            const next = [...later, laterKey(task)].slice(-200)
            localStorage.setItem(LATER, JSON.stringify(next))
            setLater(next)
          }}
          onChanged={changed}
        />
      ),
    })),
  ]
  const index = Math.min(at, Math.max(0, items.length - 1))
  const current = items[index]
  const { onCount } = props
  useLayoutEffect(() => onCount(items.length), [onCount, items.length])

  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-3 empty:hidden'>
      <AnimatePresence initial={false}>
        {props.held && (
          <TrackerRow as='div' key='held'>
            <div role='status' className='flex items-center gap-3 rounded-[20px] border border-ink/[0.06] bg-surface py-2.5 pr-2.5 pl-5 text-[14px] text-neutral-700'>
              <span className='flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white'>
                <Check size={13} weight='bold' />
              </span>
              <span className='min-w-0 flex-1'>
                <span className='block truncate'>
                  <span className='font-medium text-neutral-900'>{t(props.held.label)}</span> · {props.held.title}
                </span>
                {/* The bar is the time left to undo; the words say what happens when it runs out. */}
                {!props.held.sending && (
                  <span className='mt-1 flex items-center gap-2 text-[12px] text-neutral-500'>
                    <span className='h-1 w-16 shrink-0 overflow-hidden rounded-full bg-ink/[0.07]' aria-hidden>
                      <span key={props.held.key} className='desk-hold block h-full rounded-full bg-emerald-500' style={{ animationDuration: `${HOLD}ms` }} />
                    </span>
                    <span className='truncate'>{t('Nobody else is told until then')}</span>
                  </span>
                )}
              </span>
              {!props.held.sending && <Button onClick={props.onUndo}>{t('Undo')}</Button>}
            </div>
          </TrackerRow>
        )}
      </AnimatePresence>
      {current && (
        <section className='rounded-[20px] border border-ink/[0.06] bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]' aria-label={t('Waiting for you')}>
          <header className='mb-2 flex min-h-7 items-center gap-1 text-[13px]'>
            <h2 className='font-semibold text-[#0a6be0]'>{t('Waiting for you')}</h2>
            {items.length > 1 && (
              <span className='ml-auto flex items-center gap-0.5 text-neutral-500'>
                <button type='button' aria-label={t('Previous')} disabled={index === 0} onClick={() => setAt(index - 1)} className='t-press t-press--icon flex size-8 items-center justify-center rounded-full hover:bg-ink/[0.05] disabled:opacity-30'>
                  <CaretLeft size={14} />
                </button>
                <span className='min-w-10 text-center tabular-nums'>
                  {index + 1} / <SubtleNumber value={items.length} />
                </span>
                <button type='button' aria-label={t('Next')} disabled={index === items.length - 1} onClick={() => setAt(index + 1)} className='t-press t-press--icon flex size-8 items-center justify-center rounded-full hover:bg-ink/[0.05] disabled:opacity-30'>
                  <CaretRight size={14} />
                </button>
              </span>
            )}
          </header>
          <div key={current.key} className='t-text-soft'>
            {current.body}
          </div>
        </section>
      )}
    </div>
  )
}

/** Runs one answer at a time and says when it failed. */
function useAnswer(onChanged: () => void): [boolean, (work: () => Promise<unknown>) => void] {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  return [
    busy,
    (work) => {
      setBusy(true)
      work()
        .then(onChanged, (error: unknown) => toast.error(t(message(error))))
        .finally(() => setBusy(false))
    },
  ]
}

/** One task that waits for the reader: the facts the decision rests on, what Ebox suggests, and the answer. */
function Decision(props: {
  spaceId: string
  task: BoxTask
  definition: BoxDefinition
  model: string
  working: boolean
  onTake: (step: Step) => void
  onOpen: () => void
  onOpenThread: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { task, definition } = props
  const [noting, setNoting] = useState<string | null>(null)
  const [note, setNote] = useState('')
  // Whether the reason shown is one Ebox wrote.
  const [draft, setDraft] = useState<'none' | 'writing' | 'written'>('none')
  const [busy, answer] = useAnswer(props.onChanged)
  // After the reader asks Ebox: it is looking, then it has answered, with a suggestion on the task or in the conversation.
  const [asked, setAsked] = useState<'no' | 'looking' | 'answered'>('no')
  const suggestion = task.suggestion
  // Ebox's suggested step, when the reader may take it themselves.
  const suggested = suggestion?.action && task.can_accept && !task.accepts_changes_only ? task.actions.find((action) => action.id === suggestion.action) : undefined
  const reason = useTranslated(suggestion?.reason ?? '', !suggestion)
  const ready = task.actions.filter((action) => action.missing.length === 0 && movesOn(definition, task, action.id))
  const forward = suggested ?? ready.find((action) => !action.note) ?? ready[0]
  const others = task.actions.filter((action) => action.id !== forward?.id).slice(0, 2)
  const limit = limitOf(definition, task)
  const prepared = task.can_accept ? changesOf(definition, task, t) : []
  const working = props.working || asked === 'looking'
  const title = task.title || t('Untitled task')
  const over = limit !== undefined && limit.value > limit.limit
  useEffect(() => {
    if (asked !== 'looking') return
    // The page learns that Ebox is at work when it next reloads; from then on its own state says so.
    if (props.working) return setAsked('answered')
    const timer = setTimeout(() => setAsked('answered'), 30_000)
    return () => clearTimeout(timer)
  }, [asked, props.working])

  const take = (action: BoxTask['actions'][number]) => {
    const viaEbox = action.id === suggested?.id
    // A step that needs a reason shows it first: Ebox's own when it suggested the step, else one it drafts now.
    if (action.note && noting !== action.id) {
      setNoting(action.id)
      setNote(viaEbox ? reason.text : '')
      setDraft(viaEbox ? 'written' : 'writing')
      if (viaEbox) return
      void noteDraft(props.spaceId, task.thread_id, action.id).then((text) => {
        setDraft(text ? 'written' : 'none')
        setNote((current) => current || text)
      })
      return
    }
    // The reader sees Ebox's reason in their language; left as it is, the task keeps it as Ebox wrote it for the requester.
    const own = viaEbox && note === reason.text ? undefined : note
    setNoting(null)
    props.onTake({
      key: task.thread_id,
      title,
      label: action.label,
      to: definition.actions.find((item) => item.id === action.id)?.to ?? task.stage,
      run: () => (viaEbox ? boxApi.suggestion(props.spaceId, task.thread_id, true, task.version, own) : boxApi.act(props.spaceId, task.thread_id, action.id, task.version, note)),
    })
  }
  const scale = limit ? Math.max(limit.value, limit.limit) * 1.2 : 1
  const chosen = task.actions.find((action) => action.id === noting)

  return (
    <Ask
      title={forward ? t('{{action}}: “{{title}}”?', { action: t(forward.label), title }) : title}
      onOpen={props.onOpen}
      actions={
        chosen ? (
          <>
            <Button onClick={() => setNoting(null)}>{t('Cancel')}</Button>
            <Button variant='primary' disabled={!note.trim()} onClick={() => take(chosen)}>
              {t(chosen.label)}
            </Button>
          </>
        ) : (
          <>
            {others.map((action) => (
              <Button key={action.id} disabled={busy || action.missing.length > 0} title={action.missing.length > 0 ? t('Missing: {{fields}}', { fields: action.missing.join(', ') }) : undefined} onClick={() => take(action)}>
                {action.missing.length > 0 && <LockSimple size={12} weight='bold' className='mr-1' />}
                {t(action.label)}
              </Button>
            ))}
            {forward && (
              <Button variant='primary' disabled={busy} onClick={() => take(forward)}>
                {t(forward.label)}
              </Button>
            )}
          </>
        )
      }
    >
      <p className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <span>{t('{{name}} asked', { name: task.requester_name })}</span>
        {task.overdue ? (
          <span className='font-medium text-rose-600'>{t('{{count}} days late', { count: daysLate(task) })}</span>
        ) : (
          task.due_date && <span className='tabular-nums'>{t('Due {{date}}', { date: formatDay(task.due_date) })}</span>
        )}
        {task.evidence.map((item) => (
          <span key={item.label} className={`inline-flex items-center gap-1 ${item.filled ? '' : 'text-amber-700'}`}>
            {item.na ? <Prohibit size={12} weight='bold' className='text-neutral-400' /> : <Check size={12} weight='bold' className={item.filled ? 'text-emerald-600' : 'text-amber-400'} />}
            {item.label}
          </span>
        ))}
      </p>

      {limit && (
        <div className='max-w-md'>
          <span className='relative block h-2 rounded-full bg-neutral-100' aria-hidden>
            <span className={`box-bar absolute inset-y-0 left-0 bg-[#0a7cff] ${over ? 'rounded-l-full' : 'rounded-full'}`} style={{ width: `${(Math.min(limit.value, limit.limit) / scale) * 100}%` }} />
            {over && <span className='box-bar absolute inset-y-0 rounded-r-full bg-amber-500' style={{ left: `${(limit.limit / scale) * 100}%`, width: `${((limit.value - limit.limit) / scale) * 100}%` }} />}
            <span className='absolute -inset-y-1 w-0.5 bg-neutral-900' style={{ left: `${(limit.limit / scale) * 100}%` }} />
          </span>
          <span className='mt-1.5 flex flex-wrap gap-x-3 tabular-nums'>
            <span className={`font-medium ${over ? 'text-amber-700' : 'text-neutral-900'}`}>{formatAmount(limit.value)}</span>
            <span>{t('Limit {{amount}}', { amount: formatAmount(limit.limit) })}</span>
          </span>
        </div>
      )}

      {suggestion && noting !== suggested?.id && (
        <p className='flex gap-2 leading-relaxed text-neutral-700'>
          <Sparkle size={15} weight='fill' className='mt-0.5 shrink-0 text-violet-500' />
          <span className='line-clamp-3 min-w-0'>
            <TranslatedText text={suggestion.reason} />
          </span>
        </p>
      )}
      <Changes items={prepared} />

      {noting && (
        <div className='box-reveal grid gap-1.5'>
          <span className={`text-[12px] text-neutral-500 ${draft === 'writing' ? 't-shimmer' : ''}`}>{draft === 'writing' ? t('Ebox is drafting a reason…') : draft === 'written' ? t('Check the reason, or change it.') : t('Reason')}</span>
          <textarea
            autoFocus
            aria-label={t('Reason')}
            className='field-sizing-content min-h-16 w-full resize-none rounded-xl border border-ink/[0.1] bg-surface px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'
            value={note}
            maxLength={4000}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setNoting(null)}
          />
        </div>
      )}

      {!noting && !suggested && prepared.length > 0 && (
        <Button size='sm' className='justify-self-start' disabled={busy} onClick={() => answer(() => boxApi.suggestion(props.spaceId, task.thread_id, true, task.version))}>
          {t('Fill in')}
        </Button>
      )}
      {!noting && !suggestion && asked === 'answered' && !working && (
        // Ebox answered without a step to take, such as "wait for the quote": the answer is in the conversation.
        <button type='button' onClick={props.onOpenThread} className='flex items-center gap-1 justify-self-start font-medium text-violet-700 hover:underline'>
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
          className='flex items-center gap-1 justify-self-start font-medium text-violet-700 enabled:hover:underline disabled:text-neutral-500'
        >
          {working ? <CircleNotch size={13} className='t-spinner animate-spin' /> : <Sparkle size={13} weight='fill' />}
          {working ? t('Ebox is looking…') : t('What does Ebox think?')}
        </button>
      )}
    </Ask>
  )
}

/** A payroll sheet Ebox read: whether each column means what Ebox thinks it does. */
function ImportAsk(props: { batch: PayrollBatch; onChanged: () => void }) {
  const { t } = useTranslation()
  const { batch } = props
  const [busy, answer] = useAnswer(props.onChanged)
  return (
    <Ask
      title={t('Did Ebox read the columns of the {{period}} payroll right?', { period: batch.period })}
      actions={
        <>
          <Button disabled={busy} onClick={() => answer(() => payrollApi.discard(batch.space_id, batch.id))}>
            {t('Discard')}
          </Button>
          <Button variant='primary' disabled={busy} onClick={() => answer(() => payrollApi.confirm(batch.space_id, batch.id))}>
            {t('Yes, check everyone')}
          </Button>
        </>
      }
    >
      <p>{t('{{rows}} rows from {{file}}', { rows: batch.row_count, file: batch.source_file })}</p>
      <ul className='flex flex-wrap gap-1.5'>
        {batch.mapping.map((item) => (
          <li key={item.column} className='inline-flex max-w-full items-baseline gap-1.5 rounded-md bg-neutral-100 px-2 py-1 text-[12px]'>
            <span className='truncate font-medium text-neutral-900'>{item.header}</span>
            <span className='shrink-0 text-neutral-500'>{t(item.label)}</span>
          </li>
        ))}
      </ul>
    </Ask>
  )
}

/** A sheet of records Ebox read: its first rows under the desk's own words, taken in with one press. */
function RecordsAsk(props: { spaceId: string; definition: BoxDefinition; item: RecordImport; onChanged: () => void }) {
  const { t } = useTranslation()
  const { item } = props
  const [busy, answer] = useAnswer(props.onChanged)
  const fields = (props.definition.records?.fields ?? []).filter((field) => field.id in item.columns)
  const decide = (accept: boolean) =>
    answer(async () => {
      const { added, updated } = await officeApi.decideImport(props.spaceId, item.id, accept)
      if (accept) toast.success(t('{{added}} added, {{updated}} updated', { added, updated }))
    })
  return (
    <Ask
      title={t('Take in these {{count}} rows?', { count: item.count })}
      actions={
        <>
          <Button disabled={busy} onClick={() => decide(false)}>
            {t('Discard')}
          </Button>
          <Button variant='primary' disabled={busy} onClick={() => decide(true)}>
            {t('Yes, take them in')}
          </Button>
        </>
      }
    >
      <p className='truncate'>{item.file}</p>
      {item.left_out.length > 0 && (
        <p className='text-amber-700'>
          {t('Not taken in: {{columns}}', { columns: item.left_out.join(' · ') })}
        </p>
      )}
      <div className='overflow-x-auto rounded-xl border border-ink/[0.07]'>
        <table className='w-full text-left text-[12px] whitespace-nowrap'>
          <thead className='bg-ink/[0.03] text-neutral-500'>
            <tr>
              {fields.map((field) => (
                <th key={field.id} title={item.columns[field.id]} className='px-2.5 py-1.5 font-medium'>
                  {field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className='text-neutral-900 tabular-nums'>
            {item.rows.map((row, index) => (
              <tr key={index} className='border-t border-ink/[0.05]'>
                {fields.map((field) => (
                  <td key={field.id} className='max-w-48 truncate px-2.5 py-1.5'>
                    {valueWords(field, row[field.id], t) ?? '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {item.skipped > 0 && <p className='text-amber-700'>{t('{{count}} cells could not be read and stay empty', { count: item.skipped })}</p>}
    </Ask>
  )
}

export const RHYTHM_WORDS: Record<Rhythm, string> = { day: 'Every day', week: 'Every week', month: 'Every month', quarter: 'Every quarter', year: 'Every year' }

/** Work that would come back by itself: how often, from when, and for whom. */
function RepeatAsk(props: { spaceId: string; repeat: Repeat; onChanged: () => void }) {
  const { t } = useTranslation()
  const { repeat } = props
  const [busy, answer] = useAnswer(props.onChanged)
  const title = useTranslated(repeat.title).text
  const decide = (keep: boolean) => answer(() => officeApi.decideRepeat(props.spaceId, repeat.id, keep))
  return (
    <Ask
      title={t('{{rhythm}}: “{{title}}”?', { rhythm: t(RHYTHM_WORDS[repeat.every]), title })}
      actions={
        <>
          <Button disabled={busy} onClick={() => decide(false)}>
            {t('Discard')}
          </Button>
          <Button variant='primary' disabled={busy} onClick={() => decide(true)}>
            {t('Yes, repeat it')}
          </Button>
        </>
      }
    >
      <p className='flex flex-wrap gap-x-3 gap-y-1 tabular-nums'>
        <span>{t('First on {{date}}', { date: formatDay(repeat.next_on) })}</span>
        <span>{t('{{count}} days to do it', { count: repeat.due_days })}</span>
        <span>{repeat.assignee_name ?? t('Nobody assigned yet')}</span>
      </p>
      {repeat.reason && (
        <p className='line-clamp-2'>
          <TranslatedText text={repeat.reason} />
        </p>
      )}
    </Ask>
  )
}

export const acceptStep = (slip: SpacePayslip, t: (key: string) => string): Step => ({
  key: slip.id,
  title: slip.employee_name,
  label: t('The sheet is right'),
  run: () => payrollApi.accept(slip.space_id, slip.id),
})

/** One payslip that differs from the rules: right as it is, or a look at the details. */
function SlipAsk(props: { slip: SpacePayslip; onOpen: () => void; onTake: (step: Step) => void }) {
  const { t } = useTranslation()
  const { slip } = props
  const gap = slip.checks.find((check) => !check.ok)!
  const item = useTranslated(gap.label).text
  return (
    <Ask
      title={t('Is {{name}}’s {{item}} right as it is?', { name: slip.employee_name, item })}
      onOpen={props.onOpen}
      actions={
        <>
          <Button onClick={props.onOpen}>{t('Look closer')}</Button>
          <Button variant='primary' onClick={() => props.onTake(acceptStep(slip, t))}>
            {t('The sheet is right')}
          </Button>
        </>
      }
    >
      <SlipGap check={gap} />
    </Ask>
  )
}

/** A task Ebox drafted, such as a renewal read from a contract. */
function DraftAsk(props: { spaceId: string; task: BoxTask; onOpen: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { task } = props
  const [busy, answer] = useAnswer(props.onChanged)
  return (
    <Ask
      title={t('Track “{{title}}”?', { title: task.title || t('Untitled task') })}
      onOpen={props.onOpen}
      actions={
        <>
          <Button disabled={busy} onClick={() => answer(() => boxApi.draft(props.spaceId, task.thread_id, false))}>
            {t('Discard')}
          </Button>
          <Button variant='primary' disabled={busy} onClick={() => answer(() => boxApi.draft(props.spaceId, task.thread_id, true))}>
            {t('Keep')}
          </Button>
        </>
      }
    >
      <p className='flex flex-wrap items-center gap-x-3'>
        <span className='flex items-center gap-1 text-violet-700'>
          <Sparkle size={13} weight='fill' />
          {t('Drafted by Ebox')}
        </span>
        {task.due_date && <span className='tabular-nums'>{t('Due {{date}}', { date: formatDay(task.due_date) })}</span>}
      </p>
    </Ask>
  )
}

/** Details Ebox found for a task, to fill in with one press. */
function PreparedAsk(props: { spaceId: string; task: BoxTask; changes: Change[]; onOpen: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { task } = props
  const [busy, answer] = useAnswer(props.onChanged)
  const decide = (accept: boolean) => answer(() => boxApi.suggestion(props.spaceId, task.thread_id, accept, task.version))
  return (
    <Ask
      title={t('Fill these in for “{{title}}”?', { title: task.title || t('Untitled task') })}
      onOpen={props.onOpen}
      actions={
        <>
          <Button disabled={busy} onClick={() => decide(false)}>
            {t('Not now')}
          </Button>
          <Button variant='primary' disabled={busy} onClick={() => decide(true)}>
            {t('Fill in')}
          </Button>
        </>
      }
    >
      <Changes items={props.changes} />
      <p className='line-clamp-2'>
        <TranslatedText text={task.suggestion!.reason} />
      </p>
    </Ask>
  )
}

/** A task that lacks something: Ebox offers to ask the person who knows, or, to that person, to take it from them. */
function MissingAsk(props: { spaceId: string; task: BoxTask; mine: boolean; model: string; onOpenThread: () => void; onLater: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { task } = props
  const [busy, answer] = useAnswer(props.onChanged)
  const fields = missingOf(task).join(', ')
  const ask = () =>
    answer(() =>
      boxApi.ask(props.spaceId, task.thread_id, t('@Ebox #{{number}} still needs {{fields}}. Tell {{name}} here exactly what to send, and fill it in when they answer.', { name: task.asks.name, number: task.number, fields }), props.model)
    )
  return (
    <Ask
      title={
        props.mine
          ? t('“{{title}}” still needs {{fields}}', { title: task.title || t('Untitled task'), fields })
          : t('Ask {{name}} for {{fields}}?', { name: task.asks.name, fields })
      }
      onOpen={props.onOpenThread}
      actions={
        props.mine ? (
          <Button variant='primary' onClick={props.onOpenThread}>
            {t('Send to Ebox')}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={props.onLater}>
              {t('Not now')}
            </Button>
            <Button variant='primary' disabled={busy || !props.model} onClick={ask}>
              {t('Yes, ask')}
            </Button>
          </>
        )
      }
    >
      <p>{props.mine ? t('Send what you have and Ebox fills in the rest.') : t('For “{{title}}”. Ebox writes to them and fills in the answer.', { title: task.title || t('Untitled task') })}</p>
    </Ask>
  )
}
