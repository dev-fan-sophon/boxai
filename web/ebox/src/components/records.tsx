import { LockSimple, ArrowRight, Check, CheckCircle, FileText, IdentificationCard, Plus, Sparkle, Warning, X } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, spaceApi, workspaceApi } from '../api'
import type { BoxField, BoxState, FieldValue, RecordDetail, RecordValue, SpaceFile, SpaceRecord, WorkspaceMember } from '../api'
import { formatDay, formatTime } from '../format'
import { Avatar } from './avatar'
import { Button } from './button'
import { FieldEditor, valueWords, ValueChip } from './field-value'
import { daysUntil } from './file-kinds'
import { SourceLink } from './file-evidence'
import { Sheet } from './sheet'
import { TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How close a date is, as a ring that fills as it nears: rose once passed, amber within a month. */
function DateRing(props: { day: string; horizon?: number }) {
  const days = daysUntil(props.day)
  const horizon = props.horizon ?? 90
  const fill = days < 0 ? 1 : Math.max(0.04, 1 - days / horizon)
  const tone = days < 0 ? 'text-rose-500' : days <= 30 ? 'text-amber-500' : 'text-[#0a7cff]'
  const r = 9
  const c = 2 * Math.PI * r
  return (
    <svg width={24} height={24} viewBox='0 0 24 24' aria-hidden className={`shrink-0 -rotate-90 ${tone}`}>
      <circle cx={12} cy={12} r={r} className='fill-none stroke-ink/[0.08]' strokeWidth={3} />
      <circle cx={12} cy={12} r={r} className='box-ring fill-none stroke-current' strokeWidth={3} strokeLinecap='round' strokeDasharray={c} strokeDashoffset={c * (1 - fill)} />
    </svg>
  )
}

/** What a new Space still needs before work flows, as steps that tick off. */
export function SetupSteps(props: { state: BoxState; onAddFiles: () => void; onPeople: () => void }) {
  const { t } = useTranslation()
  const steps = props.state.setup
  if (!steps) return null
  const done = steps.filter((step) => step.done).length
  const title = (step: { id: string; label?: string }) =>
    step.id === 'rules'
      ? t('Upload the rules and templates')
      : step.id === 'people'
        ? t('Invite the people who work here')
        : step.id === 'first_task'
          ? t('Start the first task')
          : t('Give someone the role {{role}}', { role: step.label ?? '' })
  const go = (step: { id: string }) => (step.id === 'rules' ? props.onAddFiles() : step.id === 'first_task' ? document.querySelector<HTMLTextAreaElement>('textarea')?.focus() : props.onPeople())
  return (
    <section className='overflow-hidden rounded-[20px] border border-[#0a7cff]/15 bg-gradient-to-br from-[#0a7cff]/[0.06] via-surface to-surface p-5'>
      <div className='flex items-center gap-4'>
        <div className='relative size-12 shrink-0'>
          <svg viewBox='0 0 48 48' className='size-12 -rotate-90' aria-hidden>
            <circle cx={24} cy={24} r={20} className='fill-none stroke-ink/[0.07]' strokeWidth={4} />
            <circle
              cx={24}
              cy={24}
              r={20}
              className='box-ring fill-none stroke-[#0a7cff]'
              strokeWidth={4}
              strokeLinecap='round'
              strokeDasharray={2 * Math.PI * 20}
              strokeDashoffset={2 * Math.PI * 20 * (1 - done / steps.length)}
            />
          </svg>
          <span className='absolute inset-0 flex items-center justify-center text-[12px] font-semibold text-neutral-800 tabular-nums'>
            {done}/{steps.length}
          </span>
        </div>
        <div className='min-w-0'>
          <h2 className='text-[15px] font-semibold text-neutral-950'>{t('Get this Space ready')}</h2>
          <p className='text-[12px] text-neutral-500'>{t('A few steps so requests flow to the right people.')}</p>
        </div>
      </div>
      <ol className='mt-4 grid gap-2 sm:grid-cols-2'>
        {steps.map((step, index) => (
          <li key={step.id}>
            <button
              type='button'
              disabled={step.done}
              onClick={() => go(step)}
              className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-[13px] transition-[background-color,transform] duration-200 active:scale-[0.98] ${step.done ? 'bg-emerald-50/70 text-emerald-800' : 'bg-surface ring-1 ring-ink/[0.06] hover:bg-neutral-50'}`}
            >
              <span
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${step.done ? 'bg-emerald-500 text-white' : 'bg-ink/[0.06] text-neutral-500'}`}
              >
                {step.done ? <Check size={12} weight='bold' /> : index + 1}
              </span>
              <span className={`min-w-0 flex-1 ${step.done ? 'line-through decoration-emerald-300' : 'font-medium text-neutral-800'}`}>{title(step)}</span>
              {!step.done && <ArrowRight size={14} className='shrink-0 text-neutral-400' />}
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** The next tracked dates across records, such as permits expiring, on a strip from today. */
export function Upcoming(props: { state: BoxState; onOpen: (recordId: string) => void }) {
  const { t } = useTranslation()
  const items = props.state.upcoming
  if (items.length === 0) return null
  const span = 120
  return (
    <div className='px-5 pb-5'>
      <div className='relative h-2 rounded-full bg-gradient-to-r from-rose-200 via-amber-200 to-sky-100'>
        {items.map((item) => {
          const days = daysUntil(item.date)
          const left = Math.min(100, Math.max(0, (days / span) * 100))
          return (
            <button
              key={`${item.record_id}-${item.field}`}
              type='button'
              title={`${item.title} · ${item.label} · ${formatDay(item.date)}`}
              onClick={() => props.onOpen(item.record_id)}
              className={`absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface transition-transform hover:scale-125 ${days < 0 ? 'bg-rose-500' : days <= 30 ? 'bg-amber-500' : 'bg-[#0a7cff]'}`}
              style={{ left: `${left}%` }}
            />
          )
        })}
      </div>
      <div className='mt-1.5 flex justify-between text-[11px] text-neutral-400 tabular-nums'>
        <span>{t('Today')}</span>
        <span>+30</span>
        <span>+60</span>
        <span>+90</span>
        <span>+120</span>
      </div>
      <ul className='mt-3 grid gap-1.5'>
        {items.slice(0, 6).map((item) => (
          <li key={`${item.record_id}-${item.field}-row`}>
            <button type='button' onClick={() => props.onOpen(item.record_id)} className='flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-ink/[0.03]'>
              <DateRing day={item.date} />
              <span className='min-w-0 flex-1'>
                <span className='block truncate text-[13px] font-medium text-neutral-900'>{item.title}</span>
                <span className='block truncate text-[11px] text-neutral-500'>{item.label}</span>
              </span>
              <span className='text-[12px] text-neutral-500 tabular-nums'>{formatDay(item.date)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The Box's records as cards: name, identifying values, the next tracked date, and Ebox's readings waiting. */
export function RecordGallery(props: { state: BoxState; onOpen: (id: string) => void; onAdd: () => void; canWrite: boolean }) {
  const { t } = useTranslation()
  const kind = props.state.definition.records
  const [query, setQuery] = useState('')
  if (!kind) return null
  const field = (id: string) => kind.fields.find((item) => item.id === id)
  const wanted = query.trim().toLowerCase()
  const records = props.state.records.filter(
    (record) => !wanted || [record.title, ...Object.values(record.values).map((value) => valueWords(undefined, value, t) ?? '')].join(' ').toLowerCase().includes(wanted)
  )
  return (
    <section className='rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'>
      <header className='flex flex-wrap items-center gap-3 px-5 pt-4 pb-3'>
        <h2 className='text-[13px] font-semibold text-neutral-900'>{kind.label}</h2>
        <span className='text-[12px] text-neutral-400 tabular-nums'>{props.state.records.length}</span>
        <span className='flex-1' />
        {props.state.records.length > 6 && (
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Search')}
            className='h-8 w-40 rounded-full bg-ink/[0.05] px-3 text-[12px] outline-none focus:ring-2 focus:ring-[#0a7cff]/40'
          />
        )}
        {props.canWrite && (
          <Button size='sm' onClick={props.onAdd}>
            <Plus size={12} weight='bold' />
            {t('Add')}
          </Button>
        )}
      </header>
      {records.length === 0 && (
        <div className='flex flex-col items-center gap-2 px-5 pt-4 pb-8 text-center [&:has(+ul:not(:empty))]:hidden'>
          <span className='flex size-12 items-center justify-center rounded-2xl bg-[#0a7cff]/10 text-[#0a7cff]'>
            <IdentificationCard size={28} weight='duotone' />
          </span>
          <p className='max-w-sm text-[13px] text-neutral-500'>{t('Upload a document and Ebox proposes the record from it, or add one yourself.')}</p>
        </div>
      )}
      <ul className='grid grid-cols-[minmax(0,1fr)] gap-2.5 px-5 pb-5 empty:hidden sm:grid-cols-2 lg:grid-cols-3'>
        <AnimatePresence>
          {records.map((record, index) => {
            const next = (kind.track ?? [])
              .map((rule) => ({ rule, day: record.values[rule.field] }))
              .filter((item): item is { rule: { field: string; days: number }; day: string } => typeof item.day === 'string')
              .sort((a, b) => a.day.localeCompare(b.day))[0]
            // Key values first, then a few others; a draft shows what Ebox read until someone confirms it.
            const shown = [...kind.key, ...kind.fields.map((item) => item.id).filter((id) => id !== kind.title && !kind.key.includes(id))]
            const keys = shown
              .map((id) => ({ field: field(id), value: record.values[id] ?? record.proposed?.[id] }))
              .filter((item) => item.value !== undefined && valueWords(item.field, item.value, t))
              .slice(0, 3)
            const pending = Object.keys(record.proposed ?? {}).length
            return (
              <TrackerRow key={record.id} className='min-w-0' index={index}>
                <button
                  type='button'
                  onClick={() => props.onOpen(record.id)}
                  className='flex h-full w-full flex-col gap-2.5 rounded-2xl border border-ink/[0.06] bg-neutral-50/50 p-3.5 text-left transition-[background-color,transform,box-shadow] duration-200 active:scale-[0.98] [@media(hover:hover)]:hover:bg-surface [@media(hover:hover)]:hover:shadow-[0_8px_24px_-14px_rgba(0,0,0,0.18)]'
                >
                  <span className='flex items-center gap-2.5'>
                    <Avatar id={record.number * 7919} name={record.title || '?'} size='md' ring={false} />
                    <span className='min-w-0 flex-1'>
                      <span className='block truncate text-[14px] font-semibold text-neutral-900'>{record.title || t('Untitled')}</span>
                      <span className='flex flex-wrap gap-1 pt-0.5'>
                        {keys.map((item) => (
                          <span key={item.field?.id} className='max-w-full truncate rounded-md bg-ink/[0.05] px-1.5 py-px text-[11px] text-neutral-600 tabular-nums'>
                            {valueWords(item.field, item.value, t)}
                          </span>
                        ))}
                      </span>
                    </span>
                    {record.state === 'draft' && (
                      <span className='flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700'>
                        <Sparkle size={12} weight='fill' />
                        {t('Draft')}
                      </span>
                    )}
                  </span>
                  {pending > 0 && (
                    <span className='flex items-center gap-1.5 text-[12px] font-medium text-amber-700'>
                      <span className='box-live size-1.5 rounded-full bg-amber-500' />
                      {t('{{count}} values to confirm', { count: pending })}
                    </span>
                  )}
                  {next && (
                    <span className='mt-auto flex items-center gap-2 rounded-xl bg-surface px-2.5 py-1.5 ring-1 ring-ink/[0.05]'>
                      <DateRing day={next.day} />
                      <span className='min-w-0 flex-1 truncate text-[12px] text-neutral-600'>{field(next.rule.field)?.label}</span>
                      <span className='text-[12px] font-medium text-neutral-800 tabular-nums'>{formatDay(next.day)}</span>
                    </span>
                  )}
                </button>
              </TrackerRow>
            )
          })}
        </AnimatePresence>
      </ul>
    </section>
  )
}

/** One field of a record: its value with where it came from, and Ebox's readings that differ, side by side for a person to choose. */
function RecordField(props: {
  spaceId: string
  field: BoxField
  value: FieldValue | undefined
  history: RecordValue[]
  editable: boolean
  busy: boolean
  team: WorkspaceMember[]
  files: SpaceFile[]
  onSave: (value: unknown) => Promise<unknown>
  onDecide: (valueId: number, accept: boolean) => void
}) {
  const { t } = useTranslation()
  const confirmed = [...props.history].reverse().find((item) => item.state === 'confirmed')
  const proposals = props.history.filter((item) => item.state === 'proposed')
  const earlier = props.history.filter((item) => item.state === 'replaced').length
  return (
    <div className={`rounded-2xl p-3 ${proposals.length > 0 ? 'bg-amber-50/60 ring-1 ring-amber-200' : 'bg-neutral-50/70'}`}>
      <div className='flex items-center gap-2 text-[12px] text-neutral-500'>
        <span className='font-medium'>{props.field.label}</span>
        {earlier > 0 && <span className='rounded-full bg-ink/[0.05] px-1.5 text-[10px] tabular-nums'>{t('{{count}} earlier', { count: earlier })}</span>}
      </div>
      <div className='mt-1.5 min-h-7'>
        {props.editable ? (
          <FieldEditor field={props.field} value={props.value} busy={props.busy} team={props.team} files={props.files} onSave={props.onSave} />
        ) : (
          <ValueChip field={props.field} value={props.value} />
        )}
      </div>
      {confirmed && (
        <p className='mt-1 flex items-center gap-1 truncate text-[11px] text-neutral-400'>
          {confirmed.source_name ? <FileText size={12} /> : <CheckCircle size={12} />}
          <span className='truncate'>{confirmed.source_name || confirmed.decided_by || confirmed.by_name}</span>
        </p>
      )}
      {confirmed?.source && <SourceLink key={confirmed.id} spaceId={props.spaceId} fileId={confirmed.source} target={props.field.id} />}
      {proposals.map((proposal) => (
        <div key={proposal.id} className='box-reveal mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-surface p-2 ring-1 ring-amber-200'>
          <span className='min-w-0 text-[12px] text-neutral-400 line-through decoration-neutral-300'>{valueWords(props.field, props.value, t) ?? '—'}</span>
          <ArrowRight size={12} className='text-amber-500' />
          <span className='min-w-0 text-[13px] font-semibold text-neutral-900'>{valueWords(props.field, proposal.value, t)}</span>
          <span className='col-span-3 flex items-center gap-1 truncate text-[11px] text-amber-800'>
            <Sparkle size={12} weight='fill' />
            <span className='truncate'>{proposal.source_name || t('Ebox')}</span>
          </span>
          {proposal.source && <SourceLink spaceId={props.spaceId} fileId={proposal.source} target={props.field.id} />}
          {props.editable && (
            <span className='col-span-3 flex gap-1.5'>
              <Button size='sm' variant='primary' disabled={props.busy} onClick={() => props.onDecide(proposal.id, true)}>
                {t('Use this')}
              </Button>
              <Button size='sm' disabled={props.busy} onClick={() => props.onDecide(proposal.id, false)}>
                {t('Keep current')}
              </Button>
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

/** A record opened: every field with its source, readings to decide, and the tasks about it. */
export function RecordSheet(props: { spaceId: string; state: BoxState; recordId: string | 'new'; onClose: () => void; onChanged: () => void; onOpenTask: (threadId: string) => void }) {
  const { t } = useTranslation()
  const kind = props.state.definition.records!
  const [record, setRecord] = useState<RecordDetail | null>(null)
  const [draft, setDraft] = useState<Record<string, unknown>>({})
  const [duplicate, setDuplicate] = useState<SpaceRecord | null>(null)
  const [busy, setBusy] = useState(false)
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const [files, setFiles] = useState<SpaceFile[]>([])
  const editable = props.state.role !== 'viewer'
  const load = useCallback(() => {
    if (props.recordId === 'new') return
    boxApi.record(props.spaceId, props.recordId).then(setRecord, (error: unknown) => toast.error(t(message(error))))
  }, [props.spaceId, props.recordId, t])
  useEffect(load, [load])
  useEffect(() => {
    if (kind.fields.some((field) => field.type === 'person')) workspaceApi.members().then(setTeam, () => setTeam([]))
    if (kind.fields.some((field) => field.type === 'file')) spaceApi.files(props.spaceId).then(setFiles, () => setFiles([]))
  }, [kind, props.spaceId])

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
  const create = (force: boolean) =>
    run(async () => {
      const result = await boxApi.addRecord(props.spaceId, draft, force)
      if (result.duplicate) return setDuplicate(result.duplicate)
      setDuplicate(null)
      setRecord(result.record!)
    })

  const hidden = new Set(record?.hidden ?? [])
  const visibleFields = kind.fields.filter((field) => !hidden.has(field.id))
  const waiting = record?.history.filter((item) => item.state === 'proposed').length ?? 0
  return (
    <Sheet label={record?.title || kind.label} onClose={props.onClose} wide>
      <div className='grid gap-4 px-4 pb-8'>
        <header className='flex items-center gap-3'>
          <Avatar id={(record?.number ?? 0) * 7919} name={record?.title || '+'} size='md' ring={false} />
          <div className='min-w-0 flex-1'>
            <p className='text-[12px] text-neutral-500'>
              {kind.label}
              {record && <span className='ml-1.5 tabular-nums'>#{record.number}</span>}
            </p>
            <h3 className='truncate text-[18px] font-semibold tracking-[-0.01em] text-neutral-950'>{record ? record.title || t('Untitled') : t('New')}</h3>
          </div>
          {waiting > 0 && (
            <span className='flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[12px] font-medium text-amber-800'>
              <Warning size={14} weight='fill' />
              {t('{{count}} to check', { count: waiting })}
            </span>
          )}
        </header>

        {record?.state === 'draft' && editable && (
          <div className='flex flex-wrap items-center gap-2 rounded-2xl border border-violet-200 bg-violet-50 p-3 text-[13px] text-violet-900'>
            <Sparkle size={16} weight='fill' className='text-violet-600' />
            <span className='flex-1'>{t('Ebox read this from a document. Check the values, then keep it.')}</span>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(async () => setRecord(await boxApi.editRecord(props.spaceId, record.id, { keep: true })))}>
              {t('Keep')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(async () => (await boxApi.editRecord(props.spaceId, record.id, { keep: false }), props.onClose()))}>
              {t('Discard')}
            </Button>
          </div>
        )}

        {props.recordId === 'new' && !record ? (
          <div className='grid gap-2'>
            {kind.fields.map((field) => (
              <label key={field.id} className='grid gap-1 rounded-2xl bg-neutral-50/70 p-3'>
                <span className='flex items-center gap-1.5 text-[12px] font-medium text-neutral-500'>
                  {field.label}
                  {kind.key.includes(field.id) && <span className='rounded bg-[#0a7cff]/10 px-1 text-[10px] text-[#0a62cc]'>{t('Key')}</span>}
                  {kind.private?.includes(field.id) && <LockSimple size={12} />}
                </span>
                <FieldEditor
                  field={field}
                  value={draft[field.id] as FieldValue | undefined}
                  busy={busy}
                  team={team}
                  files={files}
                  onSave={async (value) => setDraft((current) => ({ ...current, [field.id]: value }))}
                />
              </label>
            ))}
            {duplicate && (
              <div className='box-reveal rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900'>
                <p>{t('#{{number}} {{title}} already has these details.', { number: duplicate.number, title: duplicate.title })}</p>
                <div className='mt-2 flex gap-2'>
                  <Button size='sm' variant='primary' onClick={() => void run(async () => setRecord(await boxApi.record(props.spaceId, duplicate.id)))}>
                    {t('Open it')}
                  </Button>
                  <Button size='sm' onClick={() => void create(true)}>
                    {t('Add anyway')}
                  </Button>
                </div>
              </div>
            )}
            <Button variant='primary' disabled={busy || Object.keys(draft).length === 0} onClick={() => void create(false)}>
              {t('Add')}
            </Button>
          </div>
        ) : record ? (
          <>
            <div className='grid gap-2 sm:grid-cols-2'>
              {visibleFields.map((field) => (
                <RecordField
                  key={field.id}
                  spaceId={props.spaceId}
                  field={field}
                  value={record.values[field.id]}
                  history={record.history.filter((item) => item.field === field.id)}
                  editable={editable}
                  busy={busy}
                  team={team}
                  files={files}
                  onSave={(value) => run(async () => setRecord(await boxApi.editRecord(props.spaceId, record.id, { values: { [field.id]: value }, version: record.version })))}
                  onDecide={(valueId, accept) => void run(async () => setRecord(await boxApi.decideValue(props.spaceId, record.id, valueId, accept)))}
                />
              ))}
            </div>
            {hidden.size > 0 && (
              <p className='flex items-center gap-1.5 text-[12px] text-neutral-400'>
                <LockSimple size={12} />
                {t('{{count}} private fields are visible to the Space’s managers only', { count: hidden.size })}
              </p>
            )}
            <section>
              <h4 className='text-[12px] font-semibold tracking-[0.04em] text-neutral-500 uppercase'>{t('Tasks')}</h4>
              {record.tasks.length === 0 ? (
                <p className='mt-2 text-[13px] text-neutral-400'>{t('No tasks yet.')}</p>
              ) : (
                <ol className='mt-2 grid gap-1.5'>
                  {record.tasks.map((task) => (
                    <li key={task.thread_id}>
                      <button
                        type='button'
                        onClick={() => props.onOpenTask(task.thread_id)}
                        className='flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left ring-1 ring-ink/[0.06] hover:bg-ink/[0.03]'
                      >
                        <span className='text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>
                        <span className='min-w-0 flex-1 truncate text-[13px] font-medium text-neutral-900'>
                          <TranslatedText text={task.title} />
                        </span>
                        <span className='text-[11px] text-neutral-500'>{formatTime(task.updated_at)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            {props.state.role === 'manager' && (
              <button
                type='button'
                className='flex items-center gap-1 justify-self-start text-[12px] text-neutral-400 hover:text-rose-600'
                onClick={() => void run(async () => (await boxApi.editRecord(props.spaceId, record.id, { archive: true }), props.onClose()))}
              >
                <X size={12} />
                {t('Archive')}
              </button>
            )}
          </>
        ) : (
          <div className='h-40 animate-pulse rounded-2xl bg-ink/[0.04]' />
        )}
      </div>
    </Sheet>
  )
}
