import { ArrowsOutSimple, CaretLeft, Lightbulb, Sparkle, WarningCircle, X } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, workspaceApi } from '../api'
import type { BoxDefinition, BoxEvent, BoxState, BoxTask, BoxView, Me, WorkspaceMember } from '../api'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const stageLabel = (definition: BoxDefinition, stage: string) =>
  stage === 'draft' ? 'Draft' : (definition.stages.find((item) => item.id === stage)?.label ?? stage)

const isFinal = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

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
            {task.assignee_name && <span>· {task.assignee_name}</span>}
            {task.due_date && (
              <span className={task.overdue ? 'font-medium text-rose-600' : ''}>
                · {task.overdue ? t('Overdue {{date}}', { date: task.due_date }) : t('Due {{date}}', { date: task.due_date })}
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
  manager: boolean
  me: Me
  onBack: () => void
  onOpenThread: (id: string) => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [task, setTask] = useState<(BoxTask & { events: BoxEvent[] }) | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const load = useCallback(() => {
    boxApi.task(props.spaceId, props.threadId).then(setTask, (error: unknown) => toast.error(t(message(error))))
  }, [props.spaceId, props.threadId, t])
  useEffect(load, [load])
  useEffect(() => {
    if (props.manager) workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [props.manager])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      setNote('')
      load()
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
      load()
    } finally {
      setBusy(false)
    }
  }

  if (!task) return <p className='px-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  const { definition } = props
  const suggestion = task.suggestion
  const suggestedAction = suggestion?.action ? definition.actions.find((action) => action.id === suggestion.action)?.label : undefined
  const needsNote = task.actions.some((action) => action.note)
  return (
    <div className='grid gap-3 px-3 pb-6'>
      <button type='button' onClick={props.onBack} className='flex items-center gap-1 text-[13px] text-neutral-500 hover:text-neutral-900'>
        <CaretLeft size={14} />
        {t('All tasks')}
      </button>
      <div>
        <p className='text-[12px] text-neutral-400'>#{task.number}</p>
        <h3 className='text-[16px] font-semibold text-neutral-900'>{task.title || t('Untitled task')}</h3>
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
          ) : task.stage !== 'draft' && !isFinal(definition, task.stage) ? (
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
            <input
              type='date'
              className={`rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px] ${task.overdue ? 'text-rose-600' : ''}`}
              value={task.due_date ?? ''}
              disabled={busy}
              onChange={(event) => void run(() => boxApi.edit(props.spaceId, task.thread_id, { due_date: event.target.value || null }, task.version))}
            />
          ) : (
            <span className={task.overdue ? 'text-rose-600' : 'text-neutral-900'}>{task.due_date ?? '—'}</span>
          )}
        </dd>
        {definition.fields.map((field) => (
          <FieldRow key={field.id} field={field} value={task.fields[field.id]} editable={task.can_edit} busy={busy}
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
            {suggestion.due_date && <li>{t('Due {{date}}', { date: suggestion.due_date })}</li>}
            {suggestion.assignee && <li>{t('Assign to {{name}}', { name: suggestion.assignee.name })}</li>}
            {suggestion.fields && Object.entries(suggestion.fields).map(([key, value]) => (
              <li key={key}>{definition.fields.find((field) => field.id === key)?.label ?? key}: {String(value)}</li>
            ))}
          </ul>
          <p className='mt-1 text-violet-700'>{suggestion.reason}</p>
          <p className='mt-1 text-[12px] text-violet-600'>{t('Nothing changes until a person accepts.')}</p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, true, task.version))}>
              {t('Accept')}
            </Button>
            <Button size='sm' disabled={busy} onClick={() => void run(() => boxApi.suggestion(props.spaceId, task.thread_id, false, task.version))}>
              {t('Dismiss')}
            </Button>
          </div>
        </div>
      )}

      {task.actions.length > 0 && (
        <div className='grid gap-2'>
          {needsNote && (
            <textarea
              className='min-h-16 w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0a7cff]'
              placeholder={t('Note (some actions need one)')}
              value={note}
              maxLength={4000}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
          <div className='flex flex-wrap gap-2'>
            {task.actions.map((action, index) => (
              <Button
                key={action.id}
                size='sm'
                variant={index === 0 ? 'primary' : 'secondary'}
                disabled={busy || (action.note && !note.trim())}
                onClick={() => void run(() => boxApi.act(props.spaceId, task.thread_id, action.id, task.version, note))}
              >
                {t(action.label)}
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
              <span className='text-neutral-400'>{new Date(event.created_at).toLocaleString()}</span>{' '}
              <span className='font-medium text-neutral-800'>{event.actor_name}</span>
              {event.via === 'agent' && <span className='text-violet-600'> ({t('via Ebox')})</span>}{' '}
              {t(definition.actions.find((action) => action.id === event.action)?.label ?? event.action)}
              {event.detail && <span className='text-neutral-500'> · {event.detail}</span>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function FieldRow(props: {
  field: BoxDefinition['fields'][number]
  value: string | number | undefined
  editable: boolean
  busy: boolean
  onSave: (value: string | number | null) => Promise<unknown>
}) {
  const [value, setValue] = useState(props.value === undefined ? '' : String(props.value))
  useEffect(() => setValue(props.value === undefined ? '' : String(props.value)), [props.value])
  const save = () => {
    if (value === (props.value === undefined ? '' : String(props.value))) return
    void props.onSave(value === '' ? null : props.field.type === 'number' ? Number(value) : value)
  }
  return (
    <>
      <dt className='text-neutral-500'>{props.field.label}</dt>
      <dd>
        {props.editable ? (
          <input
            type={props.field.type === 'number' ? 'number' : props.field.type === 'date' ? 'date' : 'text'}
            className='w-full rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
            value={value}
            disabled={props.busy}
            onChange={(event) => setValue(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => event.key === 'Enter' && save()}
          />
        ) : (
          <span className='text-neutral-900'>{value || '—'}</span>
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
    <div className='grid gap-2 px-3'>
      {draft && (
        <div className='rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px]'>
          <p className='font-medium text-amber-900'>
            {t('New Box version {{version}} by {{name}}', { version: draft.version, name: draft.author_name })}
            {draft.via === 'agent' && ` (${t('via Ebox')})`}
          </p>
          {draft.note && <p className='mt-1 text-amber-800'>{draft.note}</p>}
          <p className='mt-1 text-amber-800'>
            {t('Stages')}: {draft.definition.stages.map((stage) => stage.label).join(' → ')}
          </p>
          <p className='text-amber-800'>
            {t('Actions')}: {draft.definition.actions.map((action) => action.label).join(', ')}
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
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<BoxState | null>(null)
  const [viewId, setViewId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(props.focus)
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
  useEffect(() => setSelected(props.focus), [props.focus])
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
      <div className='min-h-0 flex-1 overflow-y-auto'>
        {selected && state.tasks.some((task) => task.thread_id === selected) ? (
          <TaskDetail
            key={selected}
            spaceId={props.spaceId}
            threadId={selected}
            definition={state.definition}
            manager={manager}
            me={props.me}
            onBack={() => setSelected(null)}
            onOpenThread={props.onOpenThread}
            onChanged={load}
          />
        ) : (
          <div className='grid gap-3 pb-6'>
            {manager && <ManagerQueue spaceId={props.spaceId} state={state} onChanged={load} />}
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
            {view.type === 'board' ? (
              <div className='grid gap-3 px-3'>
                {state.definition.stages.map((stage) => {
                  const inStage = tasks.filter((task) => task.stage === stage.id)
                  return (
                    <section key={stage.id}>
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
