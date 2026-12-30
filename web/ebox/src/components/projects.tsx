import { ArrowUp, CheckCircle, CircleNotch, Crown, FolderSimple, PencilSimple, Plus, Target } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { Me, SpacePerson } from '../api'
import { projectApi } from '../api-agents'
import type { Project, ProjectDetail, ProjectInput, ProjectPerson } from '../api-agents'
import { formatDay } from '../format'
import { DISTANCE, ease, MOTION, stagger } from '../motion'
import { Avatar } from './avatar'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'
import { Sheet } from './sheet'
import { SubtleNumber } from './subtle-number'
import { reduced, TrackerRow } from './tracker-row'
import { Translatable, TranslatedText } from './translatable'

/**
 * Projects under a desk's agent: work such as "Hire 5 local sales staff"
 * that follows the desk's tracker with its own owners and role holders.
 * The strip shows each project as a ring filling toward its target; a
 * project opens as a sheet with its stages, people, and tasks.
 */

const OWNER = 'owner'
type Stage = { id: string; label: string }
type Role = { id: string; label: string }

/** Progress toward the target as a ring; without a target, the share of tasks finished. */
function Ring(props: { project: Project; size?: number }) {
  const { done, target, total, ratio } = props.project.progress
  const size = props.size ?? 48
  const stroke = size > 60 ? 6 : 4
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const fill = ratio ?? (total > 0 ? done / total : 0)
  const complete = target !== null && done >= target
  return (
    <span className='relative inline-flex shrink-0' style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className='-rotate-90' aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className='fill-none stroke-ink/[0.07]' strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className={`box-ring fill-none ${complete ? 'stroke-emerald-500' : 'stroke-[#0a7cff]'}`}
          strokeWidth={stroke}
          strokeLinecap='round'
          strokeDasharray={c}
          strokeDashoffset={c * (1 - fill)}
        />
      </svg>
      <span className={`absolute inset-0 flex items-center justify-center font-semibold tabular-nums text-neutral-900 ${size > 60 ? 'text-[20px]' : 'text-[12px]'}`}>
        {complete ? <CheckCircle size={size > 60 ? 28 : 18} weight='fill' className='text-emerald-500' /> : <SubtleNumber value={done} format={(value) => (target ? `${value}/${target}` : String(value))} />}
      </span>
    </span>
  )
}

/** A stage in the reader's words; the project carries the desk's own. */
const labelOf = (stages: Stage[], id: string, own: string) => stages.find((stage) => stage.id === id)?.label ?? own

/** The open stages as one segmented bar, so where the work sits reads at a glance. */
function StageBar(props: { project: Project; labels: Stage[] }) {
  const stages = props.project.progress.stages.filter((stage) => !stage.final)
  const open = stages.reduce((sum, stage) => sum + stage.count, 0)
  const tones = ['bg-[#0a7cff]', 'bg-violet-500', 'bg-amber-500', 'bg-teal-500', 'bg-sky-500', 'bg-rose-500']
  if (open === 0) return <span className='block h-1.5 rounded-full bg-ink/[0.05]' />
  return (
    <span className='flex h-1.5 gap-0.5 overflow-hidden rounded-full'>
      {stages.map((stage, index) =>
        stage.count > 0 ? <span key={stage.id} title={`${labelOf(props.labels, stage.id, stage.label)} · ${stage.count}`} className={`box-bar h-full ${tones[index % tones.length]}`} style={{ flexGrow: stage.count }} /> : null
      )}
    </span>
  )
}

function Faces(props: { ids: number[]; people: SpacePerson[]; max?: number }) {
  const max = props.max ?? 4
  const nameOf = (id: number) => props.people.find((person) => person.user_id === id)?.name ?? `#${id}`
  return (
    <span className='flex -space-x-1.5'>
      {props.ids.slice(0, max).map((id) => (
        <Avatar key={id} id={id} name={nameOf(id)} size='xs' />
      ))}
      {props.ids.length > max && (
        <span className='flex size-5 items-center justify-center rounded-full bg-neutral-100 text-[9px] font-semibold text-neutral-500 ring-2 ring-surface'>+{props.ids.length - max}</span>
      )}
    </span>
  )
}

/** The "+" on a project, in reach without opening it. */
export function AddButton(props: { hiring: boolean; title: string; onClick: () => void; className?: string }) {
  const { t } = useTranslation()
  const label = `${props.hiring ? t('Add candidates') : t('Add tasks')} · ${props.title}`
  return (
    <button type='button' aria-label={label} title={props.hiring ? t('Add candidates') : t('Add tasks')} onClick={props.onClick} className={`t-press t-press--icon flex size-8 shrink-0 items-center justify-center rounded-full bg-[#0a7cff]/10 text-[#0a7cff] hover:bg-[#0a7cff]/20 ${props.className ?? ''}`}>
      <Plus size={14} weight='bold' />
    </button>
  )
}

/** Picks people for one part of a project, as toggling avatars. */
function PeoplePicker(props: { label: string; people: SpacePerson[]; selected: number[]; onChange: (ids: number[]) => void }) {
  return (
    <fieldset className='grid gap-2'>
      <legend className='mb-1.5 text-[12px] font-medium text-neutral-500'>{props.label}</legend>
      <div className='flex flex-wrap gap-1.5'>
        {props.people.map((person) => {
          const on = props.selected.includes(person.user_id)
          return (
            <button
              key={person.user_id}
              type='button'
              aria-pressed={on}
              onClick={() => props.onChange(on ? props.selected.filter((id) => id !== person.user_id) : [...props.selected, person.user_id])}
              className={`inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-[13px] t-press ${
                on ? 'border-[#0a7cff] bg-[#0a7cff]/[0.08] text-neutral-900' : 'border-ink/[0.08] text-neutral-600 [@media(hover:hover)]:hover:border-ink/[0.16]'
              }`}
            >
              <Avatar id={person.user_id} name={person.name} size='xs' ring={false} />
              {person.name}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Title, brief, target, owners, and a picker per tracker role: for a new project and for editing one. */
function ProjectForm(props: { me: Me; /** On a hiring desk each line is a position. */ hiring?: boolean; roles: Role[]; people: SpacePerson[]; initial?: Project; busy: boolean; onSubmit: (input: ProjectInput, titles: string[]) => void; onCancel?: () => void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(props.initial?.title ?? '')
  const [brief, setBrief] = useState(props.initial?.brief ?? '')
  const [target, setTarget] = useState(props.initial?.target ? String(props.initial.target) : '')
  const [picked, setPicked] = useState<Record<string, number[]>>(() => {
    const start: Record<string, number[]> = { [OWNER]: props.initial ? [] : [props.me.id] }
    for (const person of props.initial?.people ?? []) start[person.role] = [...(start[person.role] ?? []), person.user_id]
    return start
  })
  const set = (role: string) => (ids: number[]) => setPicked((current) => ({ ...current, [role]: ids }))
  const number = Number(target)
  const targetOk = target === '' || (Number.isInteger(number) && number > 0 && number <= 10_000)
  // A new form takes one project per line, all with the same people and target.
  const titles = props.initial ? [title.trim()].filter(Boolean) : linesOf(title, props.hiring ?? false)
  const ready = titles.length > 0 && titles.length <= MAX_LINES && targetOk && (picked[OWNER]?.length ?? 0) > 0

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const people: ProjectPerson[] = Object.entries(picked).flatMap(([role, ids]) => ids.map((user_id) => ({ user_id, role })))
    props.onSubmit({ title: title.trim(), brief: brief.trim(), target: target === '' ? null : number, people }, titles)
  }

  const input = 'w-full rounded-xl border border-ink/[0.1] bg-surface px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff] focus:shadow-[0_0_0_3px_rgba(10,124,255,0.15)]'
  return (
    <form onSubmit={submit} className='grid gap-4 px-5 pb-5'>
      <label className='grid gap-1.5'>
        <span className='text-[12px] font-medium text-neutral-500'>{props.hiring ? t('Positions') : t('Project name')}</span>
        {props.initial ? (
          <input autoFocus value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} className={input} />
        ) : (
          <textarea
            autoFocus
            rows={props.hiring ? 3 : 1}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={props.hiring ? t('One position per line') : t('One per line to start several')}
            className={`${input} field-sizing-content max-h-60 resize-none`}
          />
        )}
      </label>
      <label className='grid gap-1.5'>
        <span className='text-[12px] font-medium text-neutral-500'>{t('Brief for Ebox')}</span>
        <textarea value={brief} maxLength={2000} rows={3} onChange={(event) => setBrief(event.target.value)} placeholder={t('What, where, by when, and what good looks like')} className={`${input} resize-none`} />
      </label>
      <label className='grid gap-1.5'>
        <span className='flex items-center gap-1.5 text-[12px] font-medium text-neutral-500'>
          <Target size={13} weight='bold' />
          {t('Target')}
        </span>
        <span className='flex items-center gap-2'>
          <input
            inputMode='numeric'
            value={target}
            onChange={(event) => setTarget(event.target.value.replace(/\D/g, '').slice(0, 5))}
            placeholder='5'
            aria-invalid={!targetOk}
            className={`${input} w-24 text-center tabular-nums`}
          />
          <span className='text-[12px] text-neutral-400'>{t('tasks reaching the done stage')}</span>
        </span>
      </label>
      <PeoplePicker label={t('Owners')} people={props.people} selected={picked[OWNER] ?? []} onChange={set(OWNER)} />
      {props.roles.map((role) => (
        <PeoplePicker key={role.id} label={t(role.label)} people={props.people} selected={picked[role.id] ?? []} onChange={set(role.id)} />
      ))}
      <div className='flex justify-end gap-2 pt-1'>
        {props.onCancel && (
          <Button size='sm' onClick={props.onCancel}>
            {t('Cancel')}
          </Button>
        )}
        <Button size='sm' variant='primary' type='submit' disabled={!ready || props.busy}>
          {props.busy && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
          {props.initial ? t('Save') : titles.length > 1 ? t('Create {{count}}', { count: titles.length }) : t('Create project')}
        </Button>
      </div>
    </form>
  )
}

const MAX_LINES = 20
/** One title per line. Positions and names may also be listed as A、B、C; in a task's title that mark belongs to the title. */
const linesOf = (text: string, names: boolean) => [...new Set(text.split(names ? /[\n、；;]/ : /\n/).map((line) => line.trim()).filter(Boolean))]

/** The "+" of a project: several tasks at once, one per line. On a hiring desk they are candidates. */
export function AddTasksSheet(props: { spaceId: string; project: Pick<Project, 'id' | 'title'>; hiring: boolean; model: string; onClose: () => void; onAdded: () => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const titles = linesOf(text, props.hiring)
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!props.model) return toast.error(t('No model is available for your account.'))
    setBusy(true)
    try {
      const { added, known } = await projectApi.addTasks(props.spaceId, props.project.id, titles, props.model)
      const notes = [added.some((task) => task.draft) && t('They are drafts: nothing is submitted until you fill them in.'), known.length > 0 && t('Already there: {{names}}', { names: known.join(', ') })]
      toast.success(t('Added {{count}}', { count: added.length }), { description: notes.filter(Boolean).join(' ') })
      props.onAdded()
      props.onClose()
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  const label = props.hiring ? t('Add candidates') : t('Add tasks')
  return (
    <Sheet label={label} onClose={props.onClose}>
      <form onSubmit={(event) => void add(event)} className='grid gap-4 px-5 pb-6'>
        <header className='pr-8'>
          <h2 className='text-[17px] font-semibold text-neutral-950'>{label}</h2>
          <p className='mt-0.5 text-[13px] text-neutral-500'><TranslatedText text={props.project.title} /></p>
        </header>
        <textarea
          autoFocus
          rows={5}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label={label}
          placeholder={props.hiring ? t('One name per line') : t('One task per line')}
          className='field-sizing-content max-h-80 min-h-32 w-full resize-none rounded-2xl border border-ink/[0.1] bg-surface px-3.5 py-3 text-[14px] leading-relaxed text-neutral-900 outline-none focus:border-[#0a7cff] focus:shadow-[0_0_0_3px_rgba(10,124,255,0.15)]'
        />
        <div className='flex items-center justify-end gap-3'>
          {titles.length > MAX_LINES && <span className='text-[13px] text-rose-600'>{t('At most {{count}} at once', { count: MAX_LINES })}</span>}
          <Button variant='primary' type='submit' disabled={busy || titles.length === 0 || titles.length > MAX_LINES}>
            {busy && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
            {titles.length > 1 ? t('Add {{count}}', { count: titles.length }) : t('Add')}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

/** One project: where it stands, who is on it, its tasks, and a box to start the next one. */
export function ProjectSheet(props: {
  spaceId: string
  projectId: string
  me: Me
  stages: Stage[]
  roles: Role[]
  people: SpacePerson[]
  model: string
  canWrite: boolean
  onClose: () => void
  onChanged: () => void
  onOpenThread: (id: string) => void
}) {
  const { t } = useTranslation()
  const [project, setProject] = useState<ProjectDetail | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const { spaceId, projectId } = props

  const load = useCallback(() => {
    projectApi.get(spaceId, projectId).then(setProject, (error: unknown) => toast.error(t(message(error))))
  }, [spaceId, projectId, t])
  useEffect(load, [load])

  const save = async (input: ProjectInput) => {
    setBusy(true)
    try {
      await projectApi.update(spaceId, projectId, input)
      setEditing(false)
      load()
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }

  const start = async (event: { preventDefault: () => void }) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    if (!props.model) return toast.error(t('No model is available for your account.'))
    setBusy(true)
    try {
      const thread = await projectApi.startTask(spaceId, projectId, text, props.model)
      setDraft('')
      props.onChanged()
      props.onOpenThread(thread.id)
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }

  const label = (role: string) => (role === OWNER ? t('Owners') : t(props.roles.find((item) => item.id === role)?.label ?? role))
  const byRole = new Map<string, number[]>()
  for (const person of project?.people ?? []) byRole.set(person.role, [...(byRole.get(person.role) ?? []), person.user_id])

  return (
    <Sheet label={project?.title ?? t('Project')} onClose={props.onClose} wide>
      {!project ? (
        <div className='grid gap-3 px-5' aria-busy>
          <div className='h-8 w-2/3 animate-pulse rounded-lg bg-ink/[0.05]' />
          <div className='h-28 animate-pulse rounded-2xl bg-ink/[0.04]' />
        </div>
      ) : editing ? (
        <>
          <h2 className='px-5 pb-3 text-[17px] font-semibold text-neutral-900'>{t('Edit project')}</h2>
          <ProjectForm me={props.me} roles={props.roles} people={props.people} initial={project} busy={busy} onSubmit={(input) => void save(input)} onCancel={() => setEditing(false)} />
        </>
      ) : (
        <div className='grid gap-5 pb-6'>
          <header className='flex items-start gap-4 px-5 pr-12'>
            <Ring project={project} size={72} />
            <div className='min-w-0 flex-1 pt-1'>
              <h2 className='text-[19px] leading-tight font-semibold tracking-[-0.015em] text-neutral-950'><TranslatedText text={project.title} /></h2>
              <p className='mt-1 flex flex-wrap items-center gap-2 text-[12px] text-neutral-500'>
                <span className={`rounded-full px-2 py-0.5 font-medium ${project.state === 'open' ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-500'}`}>
                  {project.state === 'open' ? t('In progress') : t('Closed')}
                </span>
                <span className='tabular-nums'>{t('{{count}} open tasks', { count: project.progress.open })}</span>
              </p>
            </div>
          </header>

          {project.brief && (
            <div className='mx-5 rounded-2xl bg-ink/[0.03] px-4 py-3'>
              <Translatable text={project.brief} className='-ml-1'>
                {(text) => <p className='text-[13px] leading-relaxed whitespace-pre-wrap text-neutral-700'>{text}</p>}
              </Translatable>
            </div>
          )}

          <section className='grid gap-2 px-5' aria-label={t('Stages')}>
            <StageBar project={project} labels={props.stages} />
            <ul className='flex flex-wrap gap-x-4 gap-y-1'>
              {project.progress.stages
                .filter((stage) => stage.count > 0)
                .map((stage) => (
                  <li key={stage.id} className='flex items-center gap-1.5 text-[12px] text-neutral-500'>
                    <SubtleNumber value={stage.count} className='font-semibold text-neutral-900' />
                    {t(labelOf(props.stages, stage.id, stage.label))}
                  </li>
                ))}
            </ul>
          </section>

          <section className='grid gap-2 px-5' aria-label={t('People')}>
            {[...byRole].map(([role, ids]) => (
              <div key={role} className='flex items-center gap-3'>
                <span className='flex w-28 shrink-0 items-center gap-1 text-[12px] text-neutral-500'>
                  {role === OWNER && <Crown size={12} weight='fill' className='text-amber-500' />}
                  {label(role)}
                </span>
                <Faces ids={ids} people={props.people} max={8} />
              </div>
            ))}
          </section>

          <section className='grid gap-1.5 px-3' aria-label={t('Tasks')}>
            {project.tasks.length === 0 ? (
              <p className='px-2 py-3 text-[13px] text-neutral-400'>{t('No tasks yet. Start the first one below.')}</p>
            ) : (
              <ul className='grid gap-1'>
                <AnimatePresence initial={false}>
                  {project.tasks.map((task, index) => (
                    <TrackerRow key={task.thread_id} index={index}>
                      <button
                        type='button'
                        onClick={() => props.onOpenThread(task.thread_id)}
                        className='t-hover flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left [@media(hover:hover)]:hover:bg-ink/[0.03]'
                      >
                        <span className={`size-2 shrink-0 rounded-full ${task.actions.length > 0 ? 'bg-[#0a7cff]' : task.final ? 'bg-emerald-500' : 'bg-ink/[0.12]'}`} title={task.actions.length > 0 ? t('Your turn') : undefined} />
                        <span className='w-9 shrink-0 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>
                        <span className={`min-w-0 flex-1 truncate text-[14px] ${task.final ? 'text-neutral-400' : 'text-neutral-900'}`}>{task.title ? <TranslatedText text={task.title} /> : t('Untitled task')}</span>
                        <span className='shrink-0 rounded-full bg-ink/[0.04] px-2 py-0.5 text-[11px] text-neutral-600'>{t(labelOf(props.stages, task.stage, task.stage_label))}</span>
                        {task.due_date && <span className={`shrink-0 text-[12px] tabular-nums ${task.overdue ? 'text-rose-600' : 'text-neutral-400'}`}>{formatDay(task.due_date)}</span>}
                        {task.assignee_id && <Avatar id={task.assignee_id} name={task.assignee_name ?? ''} size='xs' ring={false} />}
                      </button>
                    </TrackerRow>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </section>

          {props.canWrite && project.state === 'open' && (
            <form onSubmit={(event) => void start(event)} className='mx-5 flex items-end gap-2 rounded-2xl border border-ink/[0.08] bg-surface p-2 focus-within:border-[#0a7cff]'>
              <textarea
                value={draft}
                rows={1}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void start(event)
                  }
                }}
                placeholder={t('Start a task in this project…')}
                className='max-h-32 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[14px] text-neutral-900 outline-none [field-sizing:content]'
              />
              <button
                type='submit'
                aria-label={t('Start task')}
                disabled={busy || !draft.trim()}
                className='flex size-9 shrink-0 items-center justify-center rounded-full bg-[#0a7cff] text-white t-press t-press--icon disabled:opacity-40'
              >
                {busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : <ArrowUp size={16} weight='bold' />}
              </button>
            </form>
          )}

          {project.can_edit && (
            <div className='flex justify-end gap-2 px-5'>
              <Button size='sm' onClick={() => void save({ state: project.state === 'open' ? 'closed' : 'open' })} disabled={busy}>
                {project.state === 'open' ? t('Close project') : t('Reopen project')}
              </Button>
              <Button size='sm' onClick={() => setEditing(true)}>
                <PencilSimple size={14} className='mr-1.5' />
                {t('Edit')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}

/**
 * The desk's projects as a strip of rings. `roles` are the tracker's roles (in the reader's words) the
 * new-project sheet offers pickers for; `people` are who can be picked.
 */
export function ProjectStrip(props: {
  spaceId: string
  me: Me
  onOpenThread: (id: string) => void
  model: string
  stages: Stage[]
  roles: Role[]
  people: SpacePerson[]
  canWrite: boolean
  /** Its tasks are candidates, so a project is a position. */
  hiring: boolean
}) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState<Project | null>(null)
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [closed, setClosed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { spaceId } = props

  const load = useCallback(() => {
    projectApi.list(spaceId, closed).then(setProjects, () => setProjects([]))
  }, [spaceId, closed])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    const timer = setInterval(load, 30_000)
    return () => {
      window.removeEventListener(SPACE_CHANGED, load)
      clearInterval(timer)
    }
  }, [load])

  const create = async ({ title: _title, ...input }: ProjectInput, titles: string[]) => {
    setBusy(true)
    try {
      const made = await projectApi.create(spaceId, { ...input, titles })
      setCreating(false)
      window.dispatchEvent(new Event(SPACE_CHANGED))
      if (made.length === 1) setOpen(made[0]!.id)
      else toast.success(t('Added {{count}}', { count: made.length }))
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }

  if (!projects) return null
  const quiet = reduced()
  const nothing = projects.length === 0 && !closed

  return (
    <section className='rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]' aria-labelledby='desk-projects'>
      <header className='flex items-center gap-3 px-5 pt-4 pb-3'>
        <FolderSimple size={15} weight='bold' className='text-neutral-400' />
        <h2 id='desk-projects' className='text-[13px] font-semibold tracking-[-0.005em] text-neutral-900'>
          {t('Projects')}
        </h2>
        {projects.length > 0 && <SubtleNumber value={projects.length} className='text-[12px] text-neutral-400' />}
        <span className='flex-1' />
        {!nothing && (
          <button type='button' aria-pressed={closed} onClick={() => setClosed((value) => !value)} className='t-press text-[12px] text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'>
            {closed ? t('Hide closed') : t('Show closed')}
          </button>
        )}
        {props.canWrite && (
          <button
            type='button'
            onClick={() => setCreating(true)}
            className='inline-flex min-h-8 items-center gap-1 rounded-full bg-ink/[0.04] px-3 text-[13px] font-medium text-neutral-800 t-press [@media(hover:hover)]:hover:bg-ink/[0.07]'
          >
            <Plus size={13} weight='bold' />
            {t('New project')}
          </button>
        )}
      </header>

      {nothing ? (
        <p className='px-5 pb-4 text-[13px] text-neutral-400'>{t('Group work under this agent with its own people and target, like “Hire 5 local sales staff”.')}</p>
      ) : (
        <ul className='flex snap-x gap-3 overflow-x-auto px-5 pb-5 [scrollbar-width:none]'>
          <AnimatePresence initial={false}>
            {projects.map((project, index) => {
              const owners = project.people.filter((person) => person.role === OWNER).map((person) => person.user_id)
              return (
                <motion.li
                  key={project.id}
                  layout={quiet ? false : 'position'}
                  initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.base }}
                  animate={{ opacity: 1, y: 0, transition: { ...ease(MOTION.listEnter, quiet), delay: quiet ? 0 : stagger(index) } }}
                  exit={{ opacity: 0, transition: ease(MOTION.listExit, quiet) }}
                  className='relative w-[248px] shrink-0 snap-start'
                >
                  <button
                    type='button'
                    onClick={() => setOpen(project.id)}
                    className={`flex h-full w-full flex-col gap-3 rounded-2xl border border-ink/[0.06] p-3.5 text-left t-hover [@media(hover:hover)]:hover:border-ink/[0.12] ${
                      project.state === 'closed' ? 'bg-transparent opacity-60' : 'bg-neutral-50/60'
                    }`}
                  >
                    <span className='flex items-center gap-3'>
                      <Ring project={project} />
                      <span className={`min-w-0 flex-1 ${props.canWrite && project.state === 'open' ? 'pr-7' : ''}`}>
                        <span className='line-clamp-2 text-[14px] leading-snug font-medium text-neutral-900'><TranslatedText text={project.title} /></span>
                      </span>
                    </span>
                    <StageBar project={project} labels={props.stages} />
                    <span className='flex items-center justify-between gap-2'>
                      <Faces ids={owners} people={props.people} />
                      <span className='text-[12px] text-neutral-400 tabular-nums' title={t('{{count}} open tasks', { count: project.progress.open })}>
                        <SubtleNumber value={project.progress.open} /> · <SubtleNumber value={project.progress.total} />
                      </span>
                    </span>
                  </button>
                  {props.canWrite && project.state === 'open' && <AddButton hiring={props.hiring} title={project.title} onClick={() => setAdding(project)} className='absolute top-2.5 right-2.5' />}
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ul>
      )}

      {creating && (
        <Sheet label={t('New project')} onClose={() => setCreating(false)} wide>
          <h2 className='px-5 pb-3 text-[17px] font-semibold text-neutral-900'>{t('New project')}</h2>
          <ProjectForm me={props.me} roles={props.roles} people={props.people} hiring={props.hiring} busy={busy} onSubmit={(input, titles) => void create(input, titles)} />
        </Sheet>
      )}
      {adding && <AddTasksSheet spaceId={spaceId} project={adding} hiring={props.hiring} model={props.model} onClose={() => setAdding(null)} onAdded={() => window.dispatchEvent(new Event(SPACE_CHANGED))} />}
      {open && (
        <ProjectSheet
          spaceId={spaceId}
          projectId={open}
          me={props.me}
          stages={props.stages}
          roles={props.roles}
          people={props.people}
          model={props.model}
          canWrite={props.canWrite}
          onClose={() => setOpen(null)}
          onChanged={load}
          onOpenThread={props.onOpenThread}
        />
      )}
    </section>
  )
}
