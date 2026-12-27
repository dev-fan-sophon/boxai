import { ArrowSquareOut, ArrowsLeftRight, CalendarCheck, Check, Copy, CurrencyCircleDollar, IdentificationCard, Lock, Paperclip, Timer, CheckCircle, CircleNotch, FileText, ListChecks, Plus, Question, Scales, WarningCircle } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, spaceApi, workspaceApi } from '../api'
import type { ArtifactKind, SpacePerson, SpaceRole } from '../api'
import type { Me, SpaceDetail, SpaceInput, SpaceTemplate, SpaceVisibility, TaskCard, TemplateFeature, TemplateLang, WorkspaceMember } from '../api'
import { SPACE_CHANGED } from './box'
import { Button } from './button'
import { Check as CheckBox, Picker, Segmented, Toggle } from './controls'
import { formatDay, formatTime } from '../format'
import i18n from '../i18n'
import { useTranslatedMap } from '../translation'
import { Avatar } from './avatar'
import { Files } from './files'
import { nameColor } from './name-color'
import { Translatable, TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'
import { AGENT_LOOKS, BoardTabs, useBoard } from './agents'
import type { AgentDirectory } from '../api-agents'

const field =
  'h-10 w-full rounded-xl border border-ink/[0.1] bg-surface px-3 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'

/** Each template's tile; a template the page does not know yet gets the blank one. */
export const TEMPLATE_LOOKS: Record<string, { icon: Icon; tone: string }> = { ...AGENT_LOOKS, blank: { icon: Plus, tone: 'bg-neutral-100 text-neutral-600' } }

/** What a template's Box enforces, as small icons with a tooltip, so the cards compare at a glance. */
const FEATURE_LOOKS: Record<TemplateFeature, { icon: Icon; label: string }> = {
  documents: { icon: Paperclip, label: 'Steps need their documents' },
  limits: { icon: CurrencyCircleDollar, label: 'Approval by amount' },
  sla: { icon: Timer, label: 'Time limits in working days' },
  dedupe: { icon: Copy, label: 'Catches duplicates' },
  dates: { icon: CalendarCheck, label: 'Tracks expiry dates' },
  follow_up: { icon: ArrowSquareOut, label: 'Hands on to another Space' },
  handover: { icon: ArrowsLeftRight, label: 'Starts a handover' },
  private: { icon: Lock, label: 'Private details' },
}

const RESULT_KINDS: Record<ArtifactKind, { label: string; icon: Icon; tone: string }> = {
  report: { label: 'Report', icon: FileText, tone: 'bg-sky-100 text-sky-700' },
  decision: { label: 'Decision', icon: Scales, tone: 'bg-amber-100 text-amber-700' },
  plan: { label: 'Plan', icon: ListChecks, tone: 'bg-emerald-100 text-emerald-700' },
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function Card(props: { title: ReactNode; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className='rounded-2xl border border-ink/[0.07] bg-surface/80 p-4 md:p-5'>
      <div className='flex items-start gap-3'>
        <div className='min-w-0 flex-1'>
          <h2 className='text-[15px] font-semibold text-neutral-900'>{props.title}</h2>
          {props.description && <p className='mt-1 text-[13px] text-neutral-500'>{props.description}</p>}
        </div>
        {props.action}
      </div>
      <div className='mt-3'>{props.children}</div>
    </section>
  )
}

function TemplateTile(props: { icon: string; name: string; summary: string; selected: boolean; open: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  const look = TEMPLATE_LOOKS[props.icon] ?? TEMPLATE_LOOKS.blank!
  return (
    <button
      type='button'
      aria-pressed={props.selected}
      onClick={props.onClick}
      className={`t-hover box-reveal relative flex items-center gap-3 rounded-2xl border p-3 text-left ${props.selected ? 'border-[#0a7cff] bg-[#0a7cff]/[0.04] shadow-[0_0_0_3px_rgba(10,124,255,0.12)]' : 'border-ink/[0.08] bg-surface [@media(hover:hover)]:hover:border-ink/[0.16]'}`}
    >
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${look.tone}`}>
        <look.icon size={20} weight='duotone' />
      </span>
      <span className='min-w-0 flex-1'>
        <span className='flex items-center gap-1.5'>
          <span className='truncate text-[14px] font-semibold text-neutral-900'>{props.name}</span>
          {props.open && <span className='shrink-0 rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] text-neutral-500'>{t('Already open')}</span>}
        </span>
        <span className='line-clamp-2 text-[12px] leading-snug text-neutral-500'>{props.summary}</span>
      </span>
      <span
        className={`flex size-5 shrink-0 items-center justify-center rounded-full transition-[background-color,opacity,scale] motion-reduce:scale-100 ${props.selected ? 'scale-100 bg-[#0a7cff] text-white opacity-100 duration-(--motion-swap-icon) ease-spring' : 'scale-75 opacity-0 duration-(--motion-swap) ease-out'}`}
        aria-hidden
      >
        <Check size={12} weight='bold' />
      </span>
    </button>
  )
}

/** How work moves on the chosen template's desk, and what it watches over. */
function TemplateFlow(props: { template: SpaceTemplate; shown: (text: string) => string }) {
  const { t } = useTranslation()
  const { template: item, shown } = props
  return (
    <div key={item.id} className='box-reveal grid gap-2.5 rounded-2xl bg-ink/[0.03] p-3'>
      <span className='flex flex-wrap items-center gap-y-1.5 text-[12px] text-neutral-600'>
        {item.stages
          .filter((stage) => !stage.final)
          .map((stage, at) => (
            <span key={at} className='flex items-center'>
              {at > 0 && <span className='mx-0.5 h-px w-2.5 bg-ink/[0.15]' aria-hidden />}
              <span className='flex items-center gap-1 rounded-full bg-surface px-2 py-0.5'>
                <span className={`size-1.5 rounded-full ${at === 0 ? 'bg-[#0a7cff]' : 'bg-neutral-400'}`} />
                {shown(stage.label)}
                {stage.sla_days && <span className='text-neutral-500 tabular-nums'>{t('{{count}}d', { count: stage.sla_days })}</span>}
              </span>
            </span>
          ))}
        <span className='mx-0.5 h-px w-2.5 bg-ink/[0.15]' aria-hidden />
        <span className='flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700'>
          <span className='size-1.5 rounded-full bg-emerald-500' />
          {shown(item.stages.find((stage) => stage.final)?.label ?? '')}
        </span>
      </span>
      {(item.features.length > 0 || item.record) && (
        <span className='flex flex-wrap items-center gap-1.5'>
          {item.record && (
            <span className='flex items-center gap-1 rounded-full bg-[#0a7cff]/10 px-2 py-0.5 text-[12px] font-medium text-[#0a62cc]'>
              <IdentificationCard size={12} weight='bold' />
              {shown(item.record)}
            </span>
          )}
          {item.features.map((feature) => {
            const look = FEATURE_LOOKS[feature]
            return (
              <span key={feature} className='flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[12px] text-neutral-600'>
                <look.icon size={13} />
                {t(look.label)}
              </span>
            )
          })}
        </span>
      )}
    </div>
  )
}

/** The Space's name, goal, and who can see it; used to create one and to edit it. */
export function SpaceForm(props: { me: Me; directory?: AgentDirectory | null; initial?: SpaceDetail; onSaved: (id: string) => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation()
  const lang: TemplateLang = i18n.language.startsWith('vi') ? 'vi' : i18n.language.startsWith('zh') ? 'zh' : 'en'
  const [name, setName] = useState(props.initial?.name ?? '')
  const [goal, setGoal] = useState(props.initial?.goal ?? '')
  const [templates, setTemplates] = useState<SpaceTemplate[]>([])
  const [template, setTemplate] = useState<SpaceTemplate | null>(null)
  const [visibility, setVisibility] = useState<SpaceVisibility>(props.initial?.visibility ?? 'workspace')
  const [members, setMembers] = useState<number[]>(props.initial?.members ?? [props.me.id])
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const [busy, setBusy] = useState(false)
  const [board, chooseBoard] = useBoard(props.directory?.boards ?? [])
  useEffect(() => {
    workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [])
  useEffect(() => {
    if (!props.initial) spaceApi.templates(lang).then(setTemplates, () => setTemplates([]))
  }, [props.initial, lang])
  // Templates are written in Vietnamese, English, and Chinese (their goals in Vietnamese and English); other readers see them translated.
  const foreign = lang === 'en' && !i18n.language.startsWith('en')
  const tr = useTranslatedMap(
    foreign
      ? templates.flatMap((item) => [item.name, item.summary, item.flow, item.goal, ...item.stages.map((stage) => stage.label), ...(item.record ? [item.record] : [])])
      : lang === 'zh'
        ? templates.map((item) => item.goal)
        : []
  )
  const shown = (text: string) => (foreign || (lang === 'zh' && templates.some((item) => item.goal === text)) ? tr(text) : text)
  const placed = new Set(props.directory?.boards.flatMap((item) => item.groups.flatMap((group) => group.agents)))
  const pick = (ids: string[]) => ids.flatMap((id) => templates.find((item) => item.id === id) ?? [])
  // Templates no board names yet come last, on every board, so none is out of reach.
  const groups = [
    ...(board?.groups ?? []).map((group) => ({ id: group.id, name: group.name, items: pick(group.agents) })),
    { id: 'rest', name: '', items: templates.filter((item) => !placed.has(item.id)) },
  ].filter((group) => group.items.length > 0)
  // A template fills in the name and goal, unless the person already changed them.
  const choose = (next: SpaceTemplate | null) => {
    if (!name.trim() || name === (template ? shown(template.name) : '')) setName(next ? shown(next.name) : '')
    if (!goal.trim() || goal === (template ? shown(template.goal) : '')) setGoal(next ? shown(next.goal) : '')
    setTemplate(next)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const input: SpaceInput = { name, goal, visibility, members, ...(template ? { template: template.id, lang } : {}) }
    try {
      const saved = props.initial ? await spaceApi.update(props.initial.id, input) : await spaceApi.create(input)
      props.onSaved(saved.id)
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card
      title={props.initial ? t('Edit space') : t('New space')}
      description={t('A space is where your team works toward one goal. Tasks and files in it belong to the team.')}
    >
      <form className='grid gap-3' onSubmit={(event) => void submit(event)}>
        {templates.length > 0 && (
          <fieldset className='grid min-w-0 gap-3'>
            <legend className='sr-only'>{t('Start from')}</legend>
            {board && <BoardTabs boards={props.directory!.boards} value={board.id} onChange={chooseBoard} className='w-fit max-w-full' />}
            <div key={board?.id} className='grid gap-3'>
              {groups.map((group) => (
                <div key={group.id} className='grid gap-1.5'>
                  {group.name && (
                    <p className='px-1 text-[12px] text-neutral-500'>
                      <TranslatedText text={group.name} />
                    </p>
                  )}
                  <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
                    {group.items.map((item) => (
                      <TemplateTile
                        key={item.id}
                        icon={item.id}
                        name={shown(item.name)}
                        summary={shown(item.summary)}
                        selected={template?.id === item.id}
                        open={props.directory?.agents.some((agent) => agent.id === item.id && agent.present) ?? false}
                        onClick={() => choose(item)}
                      />
                    ))}
                  </div>
                </div>
              ))}
              <TemplateTile icon='blank' name={t('Blank space')} summary={t('Your own goal, with the default Box. Ask Ebox later to shape it.')} selected={template === null} open={false} onClick={() => choose(null)} />
            </div>
            {template && <TemplateFlow template={template} shown={shown} />}
          </fieldset>
        )}
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Name')}
          <input className={field} value={name} maxLength={80} required placeholder={t('e.g. Q1 social insurance')} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {template ? t('Goal and how to work') : t('Goal')}
          <textarea
            className='field-sizing-content max-h-80 min-h-20 w-full rounded-xl border border-ink/[0.1] bg-surface px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'
            value={goal}
            maxLength={2000}
            placeholder={t('What the team wants done. Ebox keeps it in mind in every task here.')}
            onChange={(event) => setGoal(event.target.value)}
          />
        </label>
        <div className='grid gap-1.5 text-[13px] text-neutral-600'>
          {t('Who can see it')}
          <Segmented
            label={t('Who can see it')}
            value={visibility}
            onChange={setVisibility}
            className='w-fit'
            options={[
              { value: 'workspace', label: t('Everyone in the team') },
              { value: 'members', label: t('Only chosen members') },
            ]}
          />
        </div>
        {visibility === 'members' && (
          <fieldset className='grid gap-1.5 rounded-xl bg-neutral-50 p-3'>
            <legend className='sr-only'>{t('Members')}</legend>
            {team.map((member) => (
              <CheckBox
                key={member.user_id}
                checked={members.includes(member.user_id) || member.user_id === props.me.id}
                disabled={member.user_id === props.me.id}
                onChange={(on) => setMembers((list) => (on ? [...list, member.user_id] : list.filter((id) => id !== member.user_id)))}
              >
                {member.display_name || member.username}
              </CheckBox>
            ))}
            <p className='text-[12px] text-neutral-500'>{t('Team admins can always see every space.')}</p>
          </fieldset>
        )}
        <div className='flex gap-2'>
          <Button type='submit' variant='primary' disabled={busy}>
            {props.initial ? t('Save') : t('Create space')}
          </Button>
          <Button onClick={props.onCancel}>{t('Cancel')}</Button>
        </div>
      </form>
    </Card>
  )
}

function TaskRow(props: { task: TaskCard; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  const { task } = props
  const tr = useTranslatedMap([task.waiting[0] ?? task.stage_label ?? ''])
  return (
    <li>
      <button
        type='button'
        onClick={() => props.onOpen(task.id)}
        className='t-hover flex w-full items-start gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-ink/[0.03]'
      >
        <span className='mt-0.5 shrink-0'>
          {task.waiting.length > 0 ? (
            <Question size={16} weight='fill' className='text-amber-500' aria-label={t('Needs an answer')} />
          ) : task.status === 'running' ? (
            <CircleNotch size={16} className='animate-spin text-[#0a7cff]' aria-label={t('Running')} />
          ) : task.status === 'error' ? (
            <WarningCircle size={16} weight='fill' className='text-rose-500' aria-label={t('Failed')} />
          ) : (
            <span className='mt-1 block size-2.5 rounded-full bg-neutral-300' aria-hidden />
          )}
        </span>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[14px] text-neutral-900'>
            {task.number !== null && <span className='mr-1.5 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>}
            <TranslatedText text={task.title} />
          </span>
          <span className='line-clamp-2 block text-[12px] text-neutral-500'>
            {task.waiting.length > 0
              ? t('Waiting: {{title}}', { title: tr(task.waiting[0]) })
              : [task.stage_label && (i18n.exists(task.stage_label) ? t(task.stage_label) : tr(task.stage_label)), task.assignee_name, task.due_date && t('Due {{date}}', { date: formatDay(task.due_date) }), task.people.join(', '), formatTime(task.updated_at)]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        </span>
      </button>
    </li>
  )
}

/** Folders that hold files, with their parents, in tree order. */
/** The Space's people: their role here and their roles in the Box. Managers change them. */
function People(props: { space: SpaceDetail; boxRoles: { id: string; label: string }[] }) {
  const { t } = useTranslation()
  const [people, setPeople] = useState<SpacePerson[] | null>(null)
  const load = useCallback(() => {
    spaceApi.people(props.space.id).then(setPeople, () => setPeople([]))
  }, [props.space.id])
  useEffect(load, [load])
  const change = async (userId: number, update: { role?: SpaceRole | null; box_roles?: string[] }) => {
    try {
      await spaceApi.setPerson(props.space.id, userId, update)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  if (!people || people.length === 0) return null
  const manage = props.space.can_manage
  return (
    <Card
      title={t('People')}
      description={t('Managers change the space and its Box, members work in it, viewers only read. Roles from the team settings apply in every space.')}
    >
      <ul className='grid gap-1'>
        {people.map((person) => (
          <li key={person.user_id} className='flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-1 py-2'>
            <Avatar id={person.user_id} name={person.name} size='md' ring={false} />
            <span className='min-w-[7rem] flex-1'>
              <span className='block truncate text-[14px] font-medium' style={{ color: nameColor(person.user_id) }}>
                {person.name}
              </span>
              <span className='block truncate text-[12px] text-neutral-500'>@{person.username}</span>
            </span>
            {manage && !person.creator ? (
              <Picker
                label={t('Role')}
                className='w-28'
                value={person.role}
                onChange={(value) => value && void change(person.user_id, { role: value as SpaceRole })}
                options={[
                  { value: 'manager', label: t('Manager') },
                  { value: 'member', label: t('Member') },
                  { value: 'viewer', label: t('Viewer') },
                ]}
              />
            ) : (
              <span className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${person.role === 'manager' ? 'bg-sky-50 text-sky-700' : 'bg-ink/[0.05] text-neutral-600'}`}>
                {t(person.role === 'manager' ? 'Manager' : person.role === 'viewer' ? 'Viewer' : 'Member')}
              </span>
            )}
            {props.boxRoles.length > 0 && (
              <span className='flex w-full flex-wrap gap-1.5 pl-11'>
                {props.boxRoles.map((role) => {
                  const fromTeam = person.team_roles.includes(role.id)
                  const on = person.box_roles.includes(role.id) || fromTeam
                  const editable = manage && !fromTeam
                  return (
                    <button
                      key={role.id}
                      type='button'
                      aria-pressed={on}
                      disabled={!editable}
                      title={fromTeam ? t('Given in the team settings') : undefined}
                      onClick={() =>
                        void change(person.user_id, { box_roles: on ? person.box_roles.filter((id) => id !== role.id) : [...person.box_roles, role.id] })
                      }
                      className={`t-press flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-violet-100 text-violet-800' : editable ? 'border border-dashed border-ink/[0.15] text-neutral-400 hover:border-ink/[0.3] hover:text-neutral-700' : 'hidden'}`}
                    >
                      {on ? <Check size={12} weight='bold' /> : <Plus size={12} weight='bold' />}
                      <TranslatedText text={role.label} />
                    </button>
                  )
                })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** A Space with its tasks, results, and Box roles, reloaded whenever the Box or folder changes it. */
function useSpace(spaceId: string) {
  const { t } = useTranslation()
  const [space, setSpace] = useState<SpaceDetail | null>(null)
  const [results, setResults] = useState<Awaited<ReturnType<typeof spaceApi.artifacts>>>([])
  const [boxRoles, setBoxRoles] = useState<{ id: string; label: string }[]>([])
  const load = useCallback(() => {
    spaceApi.get(spaceId).then(setSpace, (error: unknown) => toast.error(t(message(error))))
    boxApi.get(spaceId).then((box) => setBoxRoles(box.definition.roles), () => setBoxRoles([]))
    spaceApi.artifacts(spaceId).then(setResults, () => setResults([]))
  }, [spaceId, t])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // Task cards follow their runs while anything is running.
  useEffect(() => {
    if (!space?.threads.some((task) => task.status === 'running')) return
    const timer = setTimeout(load, 5000)
    return () => clearTimeout(timer)
  }, [space, load])
  return { space, results, boxRoles, load }
}

export type SpaceSectionId = 'tasks' | 'results' | 'files' | 'people' | 'about'

/** One part of a Space shown in its Box: its tasks, results, folder, people, or goal. */
export function SpaceSection(props: {
  me: Me
  spaceId: string
  section: SpaceSectionId
  model: string
  onOpenThread: (id: string) => void
  onArchived: () => void
}) {
  const { t } = useTranslation()
  const { space, results, boxRoles, load } = useSpace(props.spaceId)
  const [editing, setEditing] = useState(false)
  const setDirect = async (direct: boolean) => {
    try {
      await spaceApi.setDirect(space!, direct)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const archive = async () => {
    if (!window.confirm(t('Archive this space? It is hidden from everyone until its creator or a team admin restores it on the team page.'))) return
    try {
      await spaceApi.archive(props.spaceId)
      props.onArchived()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  if (!space) return <p className='px-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  const body =
    props.section === 'tasks' ? (
      <Card title={t('Conversations')} description={t('A numbered one was submitted; the others are still being discussed.')}>
        {space.threads.length === 0 ? (
          <p className='text-[13px] text-neutral-500'>{t('Nothing here.')}</p>
        ) : (
          <ul>
            {space.threads.map((task) => (
              <TaskRow key={task.id} task={task} onOpen={props.onOpenThread} />
            ))}
          </ul>
        )}
      </Card>
    ) : props.section === 'results' ? (
      <Card title={t('Results')} description={t('Reports, plans, and decisions Ebox wrote in this space.')}>
        {results.length === 0 ? (
          <div className='flex items-center gap-3 rounded-2xl bg-neutral-50 px-4 py-5 text-[13px] text-neutral-500'>
            <FileText size={28} weight='duotone' className='shrink-0 text-neutral-400' />
            {t('When Ebox writes a report or asks for a decision, it lands here.')}
          </div>
        ) : (
          <ul className='grid grid-cols-[minmax(0,1fr)] gap-2'>
            {results.map((record, index) => {
              const look = RESULT_KINDS[record.kind]
              const Glyph = look.icon
              const waiting = record.wait && record.state === 'open'
              return (
                <li key={`${record.thread_id}:${record.name}`} className='box-reveal' style={{ '--i': index } as CSSProperties}>
                  <button
                    type='button'
                    onClick={() => props.onOpenThread(record.thread_id)}
                    className='t-hover flex w-full items-center gap-3 rounded-2xl border border-ink/[0.06] p-3 text-left [@media(hover:hover)]:hover:border-ink/[0.12]'
                  >
                    <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${look.tone}`}>
                      <Glyph size={16} weight='duotone' />
                    </span>
                    <span className='min-w-0 flex-1'>
                      <span className='block truncate text-[14px] font-medium text-neutral-900'>
                        <TranslatedText text={record.title} />
                      </span>
                      <span className='mt-0.5 flex items-center gap-1.5 text-[12px] text-neutral-500'>
                        <span className='shrink-0'>{t(look.label)}</span>
                        <span>·</span>
                        <span className='truncate'>
                          <TranslatedText text={record.thread_title} />
                        </span>
                      </span>
                    </span>
                    {waiting ? (
                      <span className='flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-700'>
                        <span className='box-live size-1.5 rounded-full bg-amber-500' />
                        {t('Needs an answer')}
                      </span>
                    ) : (
                      record.state === 'answered' && (
                        <span className='flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-medium text-emerald-700'>
                          <CheckCircle size={12} weight='fill' />
                          {t('Answered')}
                        </span>
                      )
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    ) : props.section === 'files' ? (
      <Files space={space} me={props.me} model={props.model} />
    ) : props.section === 'people' ? (
      <People space={space} boxRoles={boxRoles} />
    ) : editing ? (
      <SpaceForm
        me={props.me}
        initial={space}
        onSaved={() => {
          setEditing(false)
          load()
          window.dispatchEvent(new Event(SPACE_CHANGED))
        }}
        onCancel={() => setEditing(false)}
      />
    ) : (
      <Card title={<TranslatedText text={space.name} />}>
        {space.goal && (
          <Translatable text={space.goal}>
            {(shown) => <p className='text-[14px] whitespace-pre-wrap text-neutral-700'>{shown}</p>}
          </Translatable>
        )}
        <p className='mt-2 text-[12px] text-neutral-500'>{space.visibility === 'workspace' ? t('Everyone in the team') : t('Only chosen members')}</p>
        {space.can_manage && (
          <div className='mt-4 flex items-center gap-3 rounded-2xl bg-ink/[0.03] px-4 py-3'>
            <span className='min-w-0 flex-1'>
              <span className='block text-[14px] font-medium text-neutral-900'>{t('Submit complete requests at once')}</span>
              <span className='block text-[12px] text-neutral-500'>{space.direct ? t('One sentence is enough. It can be taken back until someone decides.') : t('Ebox shows a card first, and a person submits it.')}</span>
            </span>
            <Toggle label={t('Submit complete requests at once')} checked={space.direct} onChange={(direct) => void setDirect(direct)} />
          </div>
        )}
        {space.can_manage && (
          <div className='mt-3 flex gap-2'>
            <Button size='sm' onClick={() => setEditing(true)}>
              {t('Edit')}
            </Button>
            <Button size='sm' onClick={() => void archive()}>
              {t('Archive')}
            </Button>
          </div>
        )}
      </Card>
    )
  return <div className='@container grid grid-cols-[minmax(0,1fr)] gap-3 px-3 pb-6'>{body}</div>
}
