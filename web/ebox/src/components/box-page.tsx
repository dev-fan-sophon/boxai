import { ArrowsClockwise, CaretDown, ChatsCircle, CircleNotch, Copy, EnvelopeSimple, FileText, FolderSimple, GearSix, IdentificationCard, MagnifyingGlass, Question, Sparkle, SquaresFour, Target, UploadSimple, UsersThree } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api, ApiError, boxApi, spaceApi } from '../api'
import type { BoxDefinition, BoxState, BoxTask, Me, SpaceDetail, SpacePerson } from '../api'
import { projectApi } from '../api-agents'
import { officeApi } from '../api-office'
import { productionApi } from '../api-production'
import type { Project } from '../api-agents'
import { mailboxApi } from '../api-mailbox'
import type { MailboxStatus } from '../api-mailbox'
import { payrollApi } from '../api-payroll'
import type { PayrollBatch, PayslipData, SpacePayslip } from '../api-payroll'
import { formatDate, formatDay } from '../format'
import { ease, MOTION, reduced } from '../motion'
import { useTranslatedMap } from '../translation'
import { Avatar } from './avatar'
import { isFinal, labelsOf, localized, message, SPACE_CHANGED, stageLabel, TaskDetail } from './box'
import { Button } from './button'
import { Composer } from './composer'
import { Picker } from './controls'
import { acceptStep, DeskQueue, RHYTHM_WORDS, useHeldStep, yourTurn } from './desk-queue'
import type { Step } from './desk-queue'
import { DatesVisual, duesOf, FunnelVisual, moneyGroups, moneyIn, MoneyVisual, monthWords, periodKey, PeriodVisual, ProgressVisual, ResultsVisual, runsOf } from './desk-visuals'
import type { VisualProps } from './desk-visuals'
import { FaceToFace } from './face-to-face'
import { toast } from './liquid-glass/glass-toast'
import { MailboxCard } from './mailbox'
import { Payslip, SlipGap, unsettled } from './payslip'
import { MeetingCard, MeetingStart, MeetingView } from './meeting'
import { AssetsVisual, assetsOf, AwayVisual, budgetOf, BudgetVisual, LearningVisual, offToday, useOffice } from './office-visuals'
import type { OfficeData } from './office-visuals'
import { PictureTemplates } from './picture-templates'
import { ProductionDesk, useProduction, useProductionHeadline } from './production'
import { ProductionSources, sourceOf } from './production-sources'
import { AddTasksSheet, ProjectSheet, ProjectStrip } from './projects'
import { RecordGallery, RecordSheet } from './records'
import { DeskRules } from './rules'
import { Sheet } from './sheet'
import type { SpaceSectionId } from './space'
import { SubtleNumber } from './subtle-number'
import { DeskSystems, systemName, systemStatus, useDeskSystems } from './systems'
import { TranslatedText } from './translatable'

/**
 * A desk as one page: a sentence saying where it stands, the one picture its work is about, the one
 * thing that waits for the reader, and every record folded away. Details open beside the page, and
 * anything else is said to Ebox in the box at the bottom.
 */

const CARD = 'rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'

/** A block of the page that rises into place once, after the ones above it. */
function Reveal(props: { index: number; children: ReactNode }) {
  return (
    <div className='box-reveal min-w-0 empty:hidden' style={{ '--i': props.index } as CSSProperties}>
      {props.children}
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
  return <span className={`inline-flex max-w-36 shrink-0 rounded-full px-2 py-0.5 text-[12px] font-medium ${tone}`}><span className='truncate'>{t(stageLabel(props.definition, props.stage))}</span></span>
}

type Statuses = Map<string, { running: boolean; waiting: boolean }>

/** Tasks as rows: what it is, who asked, when it is due, and where it stands. */
function TaskRows(props: { state: BoxState; tasks: BoxTask[]; statuses: Statuses; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  const { definition } = props.state
  return (
    <ul>
      {props.tasks.map((task) => {
        const status = props.statuses.get(task.thread_id)
        return (
          <li key={task.thread_id} className='border-t border-ink/[0.05] first:border-t-0'>
            <button type='button' onClick={() => props.onOpen(task.thread_id)} className='t-hover flex min-h-14 w-full items-center gap-3 px-5 py-2.5 text-left [@media(hover:hover)]:hover:bg-ink/[0.03]'>
              <span className='min-w-0 flex-1'>
                <span className='flex items-center gap-1.5'>
                  <span className={`truncate text-[14px] ${isFinal(definition, task.stage) ? 'text-neutral-500' : 'font-medium text-neutral-900'}`}>{task.title || t('Untitled task')}</span>
                  {status?.running && <CircleNotch size={14} className='t-spinner shrink-0 animate-spin text-[#0a7cff]' aria-label={t('Running')} />}
                  {status?.waiting && <Question size={14} weight='fill' className='shrink-0 text-amber-500' aria-label={t('Needs an answer')} />}
                  {task.suggestion && <Sparkle size={14} weight='fill' className='shrink-0 text-violet-500' aria-label={t('Ebox suggests a change')} />}
                  {task.duplicate && !task.duplicate.merged && <Copy size={14} className='shrink-0 text-amber-500' aria-label={t('Possible duplicate')} />}
                </span>
                <span className='block truncate text-[12px] text-neutral-500'>
                  <span className='tabular-nums'>#{task.number}</span> · {task.requester_name}
                  {task.due_date && <span className={`tabular-nums ${task.overdue ? 'font-medium text-rose-600' : ''}`}> · {formatDay(task.due_date)}</span>}
                </span>
              </span>
              {task.assignee_id && <Avatar id={task.assignee_id} name={task.assignee_name ?? ''} />}
              <StagePill definition={definition} stage={task.stage} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Every record of the desk, folded away until someone looks for one. */
function AllRecords(props: { state: BoxState; tasks: BoxTask[]; statuses: Statuses; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(30)
  const { definition } = props.state
  const words = query.trim().toLowerCase()
  // Open work first, the most urgent on top; finished work after, newest first.
  const tasks = props.tasks
    .filter((task) => !words || `#${task.number} ${task.title} ${task.requester_name} ${task.assignee_name ?? ''}`.toLowerCase().includes(words))
    .sort((a, b) => {
      const done = Number(isFinal(definition, a.stage)) - Number(isFinal(definition, b.stage))
      if (done !== 0) return done
      if (!isFinal(definition, a.stage) && (a.due_at ?? Infinity) !== (b.due_at ?? Infinity)) return (a.due_at ?? Infinity) - (b.due_at ?? Infinity)
      return b.updated_at - a.updated_at
    })
  const quiet = reduced()
  return (
    <section className={`${CARD} overflow-hidden`}>
      <button type='button' aria-expanded={open} onClick={() => setOpen(!open)} className='t-hover flex min-h-13 w-full items-center gap-2 px-5 text-left text-[14px] font-medium text-neutral-900 [@media(hover:hover)]:hover:bg-ink/[0.02]'>
        {t('All records')}
        <SubtleNumber value={props.tasks.length} className='font-normal text-neutral-500' />
        <CaretDown size={15} className={`ml-auto text-neutral-500 transition-[rotate] duration-(--motion-collapse) ease-out ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={ease(MOTION.collapse, quiet)}
          >
            {props.tasks.length > 8 && (
              <label className='mx-5 mb-2 flex h-10 items-center gap-2 rounded-xl bg-ink/[0.05] px-3 text-neutral-500 focus-within:ring-2 focus-within:ring-[#0a7cff]/40'>
                <MagnifyingGlass size={15} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search tasks')} className='min-w-0 flex-1 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-500' />
              </label>
            )}
            <div className='border-t border-ink/[0.05]'>
              <TaskRows state={props.state} tasks={tasks.slice(0, shown)} statuses={props.statuses} onOpen={props.onOpen} />
              {tasks.length === 0 && <p className='px-5 py-6 text-center text-[13px] text-neutral-500'>{t('Nothing here.')}</p>}
              {tasks.length > shown && (
                <button type='button' onClick={() => setShown(shown + 50)} className='t-hover min-h-11 w-full border-t border-ink/[0.05] text-[13px] text-neutral-500 [@media(hover:hover)]:hover:bg-ink/[0.03]'>
                  {t('{{count}} more', { count: tasks.length - shown })}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

type Payroll = { batches: PayrollBatch[]; slips: SpacePayslip[]; period: string | null } | 'denied' | null

/** The payroll imports behind a desk that shows pay runs, and one month's payslips. `denied` for people who do not run payroll. */
function usePayroll(spaceId: string, on: boolean, period: string | undefined, stamp: number): Payroll {
  const [batches, setBatches] = useState<PayrollBatch[] | 'denied' | null>(null)
  const [slips, setSlips] = useState<{ period: string; list: SpacePayslip[] } | null>(null)
  useEffect(() => {
    if (!on) return
    payrollApi.batches(spaceId).then(setBatches, (error: unknown) => setBatches((current) => (error instanceof ApiError && error.status === 403 ? 'denied' : (current ?? []))))
  }, [spaceId, on, stamp])
  const batch = Array.isArray(batches) ? batches.find((item) => item.state === 'confirmed' && item.period === period) : undefined
  const version = batch ? `${batch.id}:${batch.open}:${batch.unbound}` : ''
  useEffect(() => {
    if (!version || !period) return
    payrollApi.payslips(spaceId, period).then(
      (list) => setSlips({ period, list }),
      () => setSlips(null)
    )
  }, [spaceId, period, version])
  if (!Array.isArray(batches)) return batches
  return { batches, slips: batch && slips && slips.period === period ? slips.list : [], period: batch ? period! : null }
}

/** The month a file name speaks of, as in "bang-luong-2026-11.xlsx" or "luong T11-2026.xlsx"; else last month, which payroll is usually about. */
function monthOf(name: string): string {
  const compact = /(20\d{2})(0[1-9]|1[0-2])(?!\d)/.exec(name)
  const now = new Date()
  const last = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7)
  return periodKey(name) ?? (compact ? `${compact[1]}-${compact[2]}` : last)
}

/** Which month a chosen payroll sheet is for; Ebox reads the rest. */
function ImportSheet(props: { spaceId: string; file: File; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation()
  const [month, setMonth] = useState(() => monthOf(props.file.name))
  const [busy, setBusy] = useState(false)
  const now = new Date()
  const months = [...new Set([month, ...Array.from({ length: 13 }, (_, back) => new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 7))])].sort().reverse()
  const start = async () => {
    setBusy(true)
    try {
      const file = await spaceApi.upload(props.spaceId, props.file, 'payroll')
      await payrollApi.startImport(props.spaceId, { period: month, path: file.path })
      props.onDone()
      props.onClose()
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <Sheet label={t('Which month is this payroll for?')} onClose={props.onClose}>
      <div className='grid gap-4 px-5 pb-6'>
        <h2 className='pr-10 text-[19px] font-semibold tracking-[-0.01em] text-neutral-950'>{t('Which month is this payroll for?')}</h2>
        <p className='flex items-center gap-2 text-[14px] text-neutral-600 [overflow-wrap:anywhere]'>
          <FileText size={18} weight='duotone' className='shrink-0' />
          {props.file.name}
        </p>
        <Picker label={t('Month')} className='h-11 w-full' value={month} onChange={(value) => value && setMonth(value)} options={months.map((value) => ({ value, label: monthWords(value, i18n.language) }))} />
        <Button variant='primary' disabled={busy} onClick={() => void start()}>
          {busy && <CircleNotch size={15} className='t-spinner mr-1.5 animate-spin' />}
          {busy ? t('Ebox is reading the sheet…') : t('Read the sheet')}
        </Button>
      </div>
    </Sheet>
  )
}

/** One person's payslip opened: what differs from the rules, the answer to it, and every line below. */
function SlipSheet(props: { slip: SpacePayslip; run?: BoxTask; me: Me; model: string; people: SpacePerson[]; onClose: () => void; onTake: (step: Step) => void; onImport: () => void }) {
  const { t } = useTranslation()
  const { slip, run } = props
  const open = unsettled(slip)
  const importer = run && run.requester_id !== props.me.id ? props.people.find((person) => person.user_id === run.requester_id) : undefined
  const [busy, setBusy] = useState(false)
  const sendBack = async () => {
    setBusy(true)
    try {
      // The person who imported the sheet hears whose line to look at; the amounts stay on this page.
      await api.send(run!.thread_id, `@${importer!.username} ${t('Please check the payslip of {{name}}, correct the sheet, and import it again.', { name: slip.employee_name })}`, [], props.model, [importer!.user_id])
      toast.success(t('{{name}} was asked to correct the sheet.', { name: importer!.name }))
      props.onClose()
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <Sheet label={slip.employee_name} onClose={props.onClose} wide>
      <div className='grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-6'>
        {open && (
          <section className='grid grid-cols-[minmax(0,1fr)] gap-4 rounded-3xl bg-amber-50/70 p-4 pr-12 md:p-5 md:pr-12'>
            {slip.checks
              .filter((check) => !check.ok)
              .map((check, index) => (
                <div key={index}>
                  <h3 className='mb-2 text-[15px] font-semibold text-neutral-900'>
                    <TranslatedText text={check.label} />
                  </h3>
                  <SlipGap check={check} />
                </div>
              ))}
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='primary'
                onClick={() => {
                  props.onTake(acceptStep(slip, t))
                  props.onClose()
                }}
              >
                {t('The sheet is right')}
              </Button>
              {importer ? (
                <Button disabled={busy || !props.model} onClick={() => void sendBack()}>
                  {t('Ask {{name}} to correct it', { name: importer.name })}
                </Button>
              ) : (
                <Button onClick={props.onImport}>{t('Import a corrected sheet')}</Button>
              )}
            </div>
          </section>
        )}
        {!open && slip.accepted_by && <p className='px-1 pr-12 text-[13px] text-neutral-500'>{t('{{name}} said the sheet is right.', { name: slip.accepted_by })}</p>}
        <Payslip payslip={slip} />
      </div>
    </Sheet>
  )
}

/** The reader's own latest payslip, for people who do not run payroll. */
function OwnPay(props: { spaceId: string }) {
  const { t } = useTranslation()
  const [mine, setMine] = useState<PayslipData | null | undefined>()
  useEffect(() => {
    payrollApi.mine().then(
      (list) => setMine(list.find((slip) => slip.space_id === props.spaceId) ?? null),
      () => setMine(null)
    )
  }, [props.spaceId])
  if (mine === undefined) return <div className='h-48 animate-pulse rounded-[20px] bg-ink/[0.04]' />
  if (mine) return <Payslip payslip={mine} />
  return <p className={`${CARD} px-5 py-12 text-center text-[15px] text-neutral-500`}>{t('Your payslip shows here once payroll has imported it.')}</p>
}

/** The one line that says where the desk stands. */
function useHeadline(props: Pick<VisualProps, 'state' | 'tasks' | 'yours' | 'onOpen'> & { waiting: number; projects: Project[]; run?: BoxTask; slips: SpacePayslip[]; office: OfficeData }): string {
  const { t, i18n } = useTranslation()
  const { state, tasks, waiting } = props
  const { definition } = state
  const project = props.projects.filter((item) => item.state === 'open' && item.target).sort((a, b) => b.target! - b.progress.done - (a.target! - a.progress.done))[0]
  const tr = useTranslatedMap(project ? [project.title] : [])
  const open = tasks.filter((task) => !isFinal(definition, task.stage))
  const standing = open.length === 0 ? t('Nothing in progress') : waiting > 0 ? t('{{count}} in progress, {{waiting}} waiting for you', { count: open.length, waiting }) : t('{{count}} in progress', { count: open.length })
  switch (definition.dashboard?.type) {
    case 'period': {
      if (!props.run) return standing
      const named = props.run.fields[definition.dashboard.field ?? '']
      const parts = { period: monthWords(typeof named === 'string' && named ? named : props.run.title, i18n.language), stage: t(stageLabel(definition, props.run.stage)) }
      const gaps = props.slips.filter(unsettled).length
      return gaps > 0 ? t('{{period}}: {{stage}}, {{count}} to settle', { ...parts, count: gaps }) : t('{{period}}: {{stage}}', parts)
    }
    case 'funnel': {
      if (!project) return standing
      const left = Math.max(0, project.target! - project.progress.done)
      return left === 0 ? t('{{title}}: all {{target}} found', { title: tr(project.title), target: project.target }) : t('{{title}}: {{done}} found, {{left}} to go', { title: tr(project.title), done: project.progress.done, left })
    }
    case 'money': {
      const first = moneyGroups(state, tasks).find((group) => !group.stage.final && group.sum > 0)
      if (!first) return standing
      const money = moneyIn(definition.fields.find((field) => field.id === definition.dashboard?.field))
      return t('{{stage}}: {{amount}} in {{count}}', { stage: t(first.stage.label), amount: money(first.sum), count: first.tasks.length })
    }
    case 'dates': {
      const next = duesOf({ ...props, onRecord: () => undefined })[0]
      if (!next) return standing
      if (next.days < 0) return t('{{title}} is {{count}} days late', { title: next.title, count: -next.days })
      return next.days === 0 ? t('{{title}} is due today', { title: next.title }) : t('{{title}} is due in {{count}} days', { title: next.title, count: next.days })
    }
    case 'away': {
      const { leave } = props.office
      if (!leave) return standing
      if (leave.people.length === 0) return leave.me?.left != null ? t('You have {{count}} days of annual leave left', { count: leave.me.left }) : standing
      const off = offToday(leave)
      return off.length === 0 ? t('Everyone is in today') : off.length === 1 ? t('{{name}} is off today', { name: off[0]!.name }) : t('{{count}} people are off today', { count: off.length })
    }
    case 'learning': {
      const learners = (props.office.courses ?? []).filter((course) => tasks.some((task) => task.thread_id === course.thread_id && !isFinal(definition, task.stage))).flatMap((course) => course.learners)
      return learners.length === 0 ? standing : t('{{done}} of {{total}} have finished', { done: learners.filter((person) => person.finished_at).length, total: learners.length })
    }
    case 'assets': {
      const { owned, missing } = assetsOf(state)
      if (owned.length === 0) return standing
      return missing.length > 0 ? t('{{count}} assets, {{missing}} missing', { count: owned.length, missing: missing.length }) : t('{{count}} assets, all accounted for', { count: owned.length })
    }
    case 'budget': {
      const { lines, budget, actual } = budgetOf(state)
      const over = lines.filter((line) => line.actual > line.budget).length
      if (lines.length === 0) return standing
      if (over > 0) return t('{{count}} items over budget', { count: over })
      return budget > 0 ? t('{{percent}} of the budget spent', { percent: new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }).format(actual / budget) }) : standing
    }
    default:
      return standing
  }
}

type Panel =
  | { kind: 'task' | 'record' | 'project' | 'slip'; id: string }
  | { kind: 'list'; title: string; ids: string[] }
  | { kind: 'section'; section: SpaceSectionId }
  | { kind: 'add'; project: Pick<Project, 'id' | 'title'> }
  | { kind: 'projects' | 'repeats' | 'sources' }
  | { kind: 'import'; file: File }

/** What a desk is used for most, side by side under its title; the rest is under More. */
type Tab = 'home' | 'files' | 'tasks' | 'records' | 'mailbox'
const tabFromPath = () => (new URLSearchParams(window.location.search).get('tab') ?? 'home') as Tab

const PAYROLL_FILES = '.xlsx,.csv'
const isSheet = (file: File) => /\.(xlsx|csv)$/i.test(file.name)

/** Uploads a file for a conversation and waits until Ebox can read it. */
async function readyUpload(file: File): Promise<string> {
  const { id } = await api.upload(file)
  for (let tries = 0; tries < 90; tries += 1) {
    const attachment = await api.attachment(id)
    if (attachment.status === 'ready') return id
    if (attachment.status === 'failed') throw new Error(attachment.error || 'Could not read the file')
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  throw new Error('Could not read the file')
}

export function BoxPage(props: {
  me: Me
  spaceId: string
  model: { value: string; options: string[]; onChange: (value: string) => void }
  onOpenThread: (id: string) => void
  /** The meeting open on this desk, and whether its host just started it here. */
  meeting: string | null
  onMeeting: (id: string | null) => void
  onCall?: () => void
  /** Opens the connection center, for the team's admins. */
  onConnections?: () => void
  /** The Space's results, folder, people, and goal, opened from the menu. */
  sections: (section: SpaceSectionId) => ReactNode
  onRules: () => void
}) {
  const { t } = useTranslation()
  const { spaceId } = props
  const [raw, setRaw] = useState<BoxState | null>(null)
  const [space, setSpace] = useState<SpaceDetail | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [mailbox, setMailbox] = useState<MailboxStatus | null>(null)
  const [people, setPeople] = useState<SpacePerson[]>([])
  const [failed, setFailed] = useState('')
  const [stamp, setStamp] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  // A project named in a conversation opens on its desk.
  const [panel, setPanel] = useState<Panel | null>(() => {
    const project = new URLSearchParams(window.location.search).get('project')
    return project ? { kind: 'project', id: project } : null
  })
  const [tab, showTab] = useState(tabFromPath)
  const setTab = (next: Tab) => {
    showTab(next)
    setPanel(null)
    // The address keeps the tab, so coming back from a conversation or sharing the link opens it again.
    window.history.replaceState(null, '', `/ebox/s/${spaceId}${next === 'home' ? '' : `?tab=${next}`}`)
  }
  // How many things the queue holds, so the headline and the queue say the same number.
  const [waiting, setWaiting] = useState(0)
  const [dropping, setDropping] = useState(false)
  // Files just handed over, until Ebox has read them.
  const [dropped, setDropped] = useState(false)
  const [face, setFace] = useState(false)
  // The meeting this person just started here, which their device records.
  const [started, setStarted] = useState<string | null>(null)
  // The composer floats over the page and grows with its text and attachments; the page ends below it.
  const [composerEl, composerRef] = useState<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(160)
  const files = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!composerEl) return
    const observer = new ResizeObserver(() => setComposerHeight(composerEl.offsetHeight))
    observer.observe(composerEl)
    return () => observer.disconnect()
  }, [composerEl])
  const tr = useTranslatedMap(raw ? labelsOf(raw) : [])
  const type = raw?.definition.dashboard?.type ?? 'progress'

  const load = useCallback(
    () =>
      Promise.all([boxApi.get(spaceId), spaceApi.get(spaceId), projectApi.list(spaceId).catch(() => [])]).then(
        ([box, detail, list]) => {
          setRaw(box)
          setSpace(detail)
          setProjects(list)
          setFailed('')
          setStamp(Date.now())
        },
        (error: unknown) => setFailed(message(error))
      ),
    [spaceId]
  )
  const refresh = useCallback(() => void load(), [load])
  useEffect(refresh, [refresh])
  useEffect(() => {
    spaceApi.people(spaceId).then(setPeople, () => setPeople([]))
  }, [spaceId])
  useEffect(() => {
    if (type === 'funnel') mailboxApi.get(spaceId).then(setMailbox, () => setMailbox(null))
  }, [spaceId, type, stamp])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, refresh)
    // A standing page: other people and Ebox change it while it is open.
    const timer = setInterval(refresh, 15_000)
    return () => {
      window.removeEventListener(SPACE_CHANGED, refresh)
      clearInterval(timer)
    }
  }, [refresh])

  const statuses: Statuses = useMemo(
    () => new Map((space?.threads ?? []).map((thread) => [thread.id, { running: thread.status === 'running', waiting: thread.waiting.length > 0 }])),
    [space]
  )
  const running = useMemo(() => new Set([...statuses].filter(([, status]) => status.running).map(([id]) => id)), [statuses])
  const { held, take, undo } = useHeldStep(load)
  const closePanel = useCallback(() => setPanel(null), [])

  const full = raw ? localized(raw, tr) : null
  // A step just taken shows at once, while it can still be undone.
  const state = full && held?.to ? { ...full, tasks: full.tasks.map((task) => (task.thread_id === held.key ? { ...task, stage: held.to!, actions: [], suggestion: null, overdue: false } : task)) } : full
  const definition = state?.definition
  const office = useOffice(spaceId, type, stamp)
  // Closing a course asks for nobody's decision while people still have time to finish it.
  const studying = new Set((office.courses ?? []).filter((course) => course.learners.some((person) => !person.finished_at)).map((course) => course.thread_id))
  // On the production desk most conversations are questions about the plan; one is a problem to handle once it says what, where, or who.
  const question = (task: BoxTask) => type === 'production' && !task.assignee_id && Object.keys(task.fields).length === 0
  const yours = new Set(state?.tasks.filter((task) => task.stage !== 'draft' && !question(task) && yourTurn(state.definition, task) && (task.overdue || !studying.has(task.thread_id))).map((task) => task.thread_id))
  // Someone who neither manages the desk nor holds a role on it sees their own work.
  const own = state?.role === 'member' && state.my_roles.length === 0
  const tasks = (state?.tasks ?? []).filter((task) => task.stage !== 'draft' && (!own || task.requester_id === props.me.id || task.assignee_id === props.me.id || yours.has(task.thread_id)))

  const runs = state && type === 'period' ? runsOf(state, tasks) : []
  const run = runs.find((task) => task.thread_id === picked) ?? runs[0]
  const payroll = usePayroll(spaceId, type === 'period', periodKey(run?.fields[definition?.dashboard?.field ?? '']), stamp)
  const imports = payroll && payroll !== 'denied' ? payroll : null
  const slips = (imports?.slips ?? []).map((slip) => (slip.id === held?.key ? { ...slip, accepted_by: props.me.username } : slip))
  const batch = imports?.batches.find((item) => item.state === 'confirmed' && item.period === imports.period)
  const previous = batch && imports?.batches.filter((item) => item.state === 'confirmed' && item.period < batch.period).sort((a, b) => b.period.localeCompare(a.period))[0]
  const openTask = (id: string) => setPanel({ kind: 'task', id })
  const production = useProduction(spaceId, type === 'production', stamp)
  const planned = useProductionHeadline(production.view)
  // A change on the production page can take a system away or bring one.
  const systems = useDeskSystems(spaceId, `${stamp}:${production.view?.connection?.id}:${production.view?.connection?.last_sync}:${production.view?.mes?.id}:${production.view?.mes?.last_sync}`)
  const unwell = systems.find((item) => systemStatus(item, t).bad)
  const standing = useHeadline({ state: state ?? EMPTY, tasks, yours, waiting, onOpen: openTask, projects, run, slips, office })
  const headline = type === 'production' ? planned : standing

  const start = async (text: string, attachments: string[], mentions: number[]) => {
    if (!props.model.value) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    try {
      const created = await spaceApi.startTask(spaceId, text, attachments, props.model.value, mentions)
      props.onOpenThread(created.id)
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: t(message(error)) })
      return false
    }
  }

  if (production.failed && !production.view) return <p className='px-6 pt-6 text-[13px] text-rose-600'>{t(production.failed)}</p>
  if (failed && !state) return <p className='px-6 pt-6 text-[13px] text-rose-600'>{t(failed)}</p>
  if (!state || !definition || !space || (type === 'period' && payroll === null) || (type === 'production' && !production.view)) {
    return (
      <div className='mx-auto grid w-full max-w-5xl gap-4 px-4 pt-6 md:px-8' aria-busy>
        <div className='h-10 w-72 max-w-full animate-pulse rounded-xl bg-ink/[0.04]' />
        <div className='h-72 animate-pulse rounded-[20px] bg-ink/[0.04]' />
        <div className='h-28 animate-pulse rounded-[20px] bg-ink/[0.04]' />
      </div>
    )
  }

  const writer = state.role !== 'viewer'
  const manager = state.role === 'manager'
  const denied = payroll === 'denied'
  // A leave desk's sheet holds everyone's balance, so its managers bring it.
  const takesFiles = writer && !denied && (['period', 'dates', 'assets', 'budget', 'learning'].includes(type) || (type === 'away' && manager) || (type === 'production' && production.view?.rights.plan))
  const kept = type === 'assets' || type === 'budget' ? state.records.length : (office.leave?.me?.entitlement ?? office.leave?.people.length ?? 0)
  const empty = production.view ? production.view.lists.length === 0 : tasks.length === 0 && projects.length === 0 && state.upcoming.length === 0 && kept === 0 && !denied
  const meetings = definition.template === 'meetings'
  const studio = definition.template === 'studio'
  const open = state.meetings ?? []
  if (meetings && props.meeting) {
    return <MeetingView key={props.meeting} id={props.meeting} me={props.me} people={people} record={props.meeting === started} onClose={() => props.onMeeting(null)} onChanged={refresh} />
  }
  // To-dos a meeting handed out have no document to picture: they wait in the queue and the records.
  const pictured = meetings ? tasks.filter((task) => task.stage !== 'scheduled' || running.has(task.thread_id)) : tasks
  const visual: VisualProps = { state, tasks, yours, running, onOpen: openTask, onList: (title, list) => setPanel({ kind: 'list', title, ids: list.map((task) => task.thread_id) }) }
  const openRecord = (id: string) => setPanel({ kind: 'record', id })

  const receive = async (list: File[]) => {
    if (list.length === 0) return
    if (type === 'period') return setPanel({ kind: 'import', file: list[0]! })
    if (type === 'production') {
      const sheets = list.filter(isSheet)
      if (sheets.length < list.length) toast.error(t('Only .xlsx and .csv files can go into the plan.'))
      setDropped(true)
      // One after another: each list lands on the plan the one before it left.
      for (const file of sheets) {
        try {
          const stored = await spaceApi.upload(spaceId, file, '')
          production.setView(await productionApi.importLists(spaceId, stored.id))
        } catch (error) {
          toast.error(file.name, { description: t(message(error)) })
        }
      }
      return setDropped(false)
    }
    if (type === 'learning') {
      setDropped(true)
      try {
        await start(t('Improve this training material, and suggest who should learn it and by when.'), await Promise.all(list.slice(0, 10).map(readyUpload)), [])
      } catch (error) {
        toast.error(t(message(error)))
      }
      return setDropped(false)
    }
    // A list, such as the assets or the leave balances, becomes records once a manager confirms it.
    const sheets = definition.records ? list.filter(isSheet) : []
    if (sheets.length > 0) setDropped(true)
    const read = await Promise.allSettled(
      sheets.map(async (file) => {
        const stored = await spaceApi.upload(spaceId, file, '')
        await officeApi.importRecords(spaceId, stored.id)
      })
    )
    setDropped(false)
    const unread = read.find((result) => result.status === 'rejected')
    if (unread) toast.error(t(message(unread.reason)))
    else if (sheets.length > 0 && !manager) toast.success(t('Ebox read it. The desk’s manager confirms it.'))
    list = list.filter((file) => !sheets.includes(file))
    if (list.length === 0) return window.dispatchEvent(new Event(SPACE_CHANGED))
    const results = await Promise.allSettled(list.map((file) => spaceApi.upload(spaceId, file, '')))
    const lost = results.find((result) => result.status === 'rejected')
    if (lost) toast.error(t(message(lost.reason)))
    if (results.some((result) => result.status === 'fulfilled')) toast.success(t('Ebox is reading them. Dates it finds show here.'))
    window.dispatchEvent(new Event(SPACE_CHANGED))
  }
  const pick = () => files.current?.click()
  const say = () => composerEl?.querySelector('textarea')?.focus()

  const menu: { label: string; icon: Icon; panel: Panel }[] = [
    { label: t('People'), icon: UsersThree, panel: { kind: 'section', section: 'people' } },
    { label: t('Results'), icon: FileText, panel: { kind: 'section', section: 'results' } },
    ...(state.repeats.some((item) => item.state === 'active') ? [{ label: t('Repeating work'), icon: ArrowsClockwise, panel: { kind: 'repeats' as const } }] : []),
    { label: t('Projects'), icon: Target, panel: { kind: 'projects' } },
    { label: t('Goal and settings'), icon: GearSix, panel: { kind: 'section', section: 'about' } },
  ]

  const tabs: { id: Tab; label: string; icon: Icon; count?: number }[] = [
    { id: 'home', label: t('Home'), icon: SquaresFour },
    { id: 'files', label: t('Files'), icon: FolderSimple, count: state.file_count },
    { id: 'tasks', label: t('Conversations'), icon: ChatsCircle },
    ...(definition.records ? [{ id: 'records' as const, label: definition.records.label, icon: IdentificationCard, count: state.records.length }] : []),
    ...(mailbox?.eligible ? [{ id: 'mailbox' as const, label: t('Résumé inbox'), icon: EnvelopeSimple }] : []),
  ]
  const at = tabs.some((item) => item.id === tab) ? tab : 'home'
  const takesDrop = takesFiles && at === 'home'

  const source =
    type === 'period' && batch ? (
      <Source label={t('Payroll sheet, {{date}}', { date: formatDate(batch.confirmed_at ?? batch.created_at) })} onClick={writer ? pick : undefined} title={t('Import a corrected sheet')} />
    ) : type === 'funnel' && mailbox?.mailbox ? (
      <Source
        tone={mailbox.mailbox.last_error ? 'bg-rose-500' : mailbox.mailbox.state === 'paused' ? 'bg-amber-500' : undefined}
        label={mailbox.mailbox.last_error ? t('The mailbox needs attention') : t('Mailbox: {{count}} received', { count: mailbox.mailbox.counts.received })}
        onClick={() => setTab('mailbox')}
      />
    ) : type === 'funnel' && mailbox?.eligible && manager ? (
      <Source tone='bg-neutral-300' label={t('Connect the résumé mailbox')} onClick={() => setTab('mailbox')} />
    ) : production.view ? (
      <Source {...sourceOf(production.view, t)} onClick={() => setPanel({ kind: 'sources' })} />
    ) : (
      <Source label={t('Live')} />
    )
  const linked = type !== 'production' && systems.length > 0 && (
    <Source
      tone={unwell ? 'bg-rose-500' : undefined}
      label={unwell ? t('{{system}} needs attention', { system: systemName(unwell, t) }) : systems.length === 1 ? systemName(systems[0]!, t) : t('{{count}} connected systems', { count: systems.length })}
      onClick={() => setPanel({ kind: 'sources' })}
    />
  )

  return (
    <div
      className='relative flex min-h-0 flex-1 flex-col'
      onDragOver={(event) => {
        if (!takesDrop || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(event) => {
        setDropping(false)
        // The message box takes the files dropped on it.
        if (!takesDrop || event.defaultPrevented) return
        event.preventDefault()
        void receive([...event.dataTransfer.files])
      }}
    >
      <input
        ref={files}
        type='file'
        className='hidden'
        multiple={type !== 'period'}
        accept={type === 'period' || type === 'production' ? PAYROLL_FILES : undefined}
        onChange={(event) => {
          void receive([...(event.target.files ?? [])])
          event.target.value = ''
        }}
      />
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <div className='mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 md:px-8' style={{ paddingBottom: composerHeight + 24 }}>
          <Reveal index={0}>
            <header className='grid grid-cols-[minmax(0,1fr)] gap-3 pt-2 pb-1'>
              <div className='min-w-0'>
                <p className='truncate text-[14px] text-neutral-500'>
                  <TranslatedText text={space.name} />
                </p>
                {!empty && !denied && (
                  <div className='mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1.5' aria-live='polite'>
                    <h1 className='text-[22px] leading-snug font-semibold tracking-[-0.02em] text-balance text-neutral-950 md:text-[26px]'>{headline}</h1>
                    {source}
                    {linked}
                  </div>
                )}
                {empty && !denied && linked && <div className='mt-1.5 flex'>{linked}</div>}
              </div>
              {/* The tabs scroll sideways on a phone; More stays in reach at their end. */}
              <div className='-mx-1 flex items-center gap-0.5'>
                <div role='tablist' aria-label={space.name} className='flex min-w-0 gap-1.5 overflow-x-auto p-1 [scrollbar-width:none]'>
                  {tabs.map((item) => (
                    <button
                      key={item.id}
                      type='button'
                      role='tab'
                      aria-selected={item.id === at}
                      onClick={() => setTab(item.id)}
                      className={`t-press flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50 ${item.id === at ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}
                    >
                      <item.icon size={16} weight={item.id === at ? 'fill' : 'regular'} />
                      {item.label}
                      {item.count !== undefined && item.count > 0 && <SubtleNumber value={item.count} className='text-[13px] opacity-60' />}
                    </button>
                  ))}
                </div>
                <Menu>
                  <MenuTrigger className='t-press flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-ink/[0.05] px-3.5 text-[14px] font-medium text-neutral-700 outline-none hover:bg-ink/[0.08] focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50'>
                    {t('More pages')}
                    <CaretDown size={13} />
                  </MenuTrigger>
                  <MenuContent
                    align='end'
                    sideOffset={6}
                    className='z-40 min-w-52 origin-[var(--transform-origin)] rounded-2xl border border-ink/[0.08] bg-surface p-1 text-[14px] text-neutral-800 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.25)] outline-none transition-[opacity,scale] duration-(--motion-overlay-enter) ease-out data-[ending-style]:scale-(--scale-tiny) data-[ending-style]:opacity-0 data-[ending-style]:duration-(--motion-overlay-exit) data-[starting-style]:scale-(--scale-medium) data-[starting-style]:opacity-0 motion-reduce:transition-[opacity]'
                  >
                    {menu.map((item) => (
                      <MenuItem key={item.label} onSelect={() => setPanel(item.panel)} className='flex min-h-10 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 outline-none select-none data-[highlighted]:bg-ink/[0.06]'>
                        <item.icon size={17} className='shrink-0 text-neutral-500' />
                        {item.label}
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>
              </div>
            </header>
          </Reveal>

          {at === 'files' && <DeskRules spaceId={spaceId} onRules={props.onRules} />}
          {at !== 'home' && (
            <div key={at} className='box-reveal min-w-0'>
              {at === 'records' ? (
                <RecordGallery state={state} canWrite={writer} onOpen={openRecord} onAdd={() => openRecord('new')} />
              ) : at === 'mailbox' ? (
                <MailboxCard spaceId={spaceId} canManage={manager} />
              ) : (
                <div className='-mx-3'>{props.sections(at)}</div>
              )}
            </div>
          )}

          {at === 'home' && (<>
          {meetings && writer && !open.some((meeting) => meeting.state === 'live') && (
            <Reveal index={1}>
              <MeetingStart
                spaceId={spaceId}
                me={props.me}
                model={props.model.value}
                features={props.me.voice}
                onOpen={(id, record) => {
                  if (record) setStarted(id)
                  props.onMeeting(id)
                }}
                onFace={() => setFace(true)}
                onOpenThread={props.onOpenThread}
              />
            </Reveal>
          )}

          {studio && writer && (
            <Reveal index={1}>
              <PictureTemplates onStart={(text, attachments) => start(text, attachments, [])} />
            </Reveal>
          )}

          {open.length > 0 && (
            <Reveal index={1}>
              <div className='grid gap-3'>
                {open.map((meeting) => (
                  <MeetingCard key={meeting.id} meeting={meeting} onOpen={props.onMeeting} />
                ))}
              </div>
            </Reveal>
          )}

          <Reveal index={1}>
            {(meetings || studio) && pictured.length === 0 && writer ? null : empty ? (
              <section className={`grid justify-items-center gap-2 rounded-[20px] border-2 border-dashed px-6 py-14 text-center transition-colors ${dropping ? 'border-[#0a7cff] bg-[#0a7cff]/[0.05]' : 'border-ink/[0.1]'}`}>
                <h1 className='text-[24px] leading-snug font-semibold tracking-[-0.02em] text-balance text-neutral-950'>{definition.dashboard?.question ? t(definition.dashboard.question) : t('What needs doing here?')}</h1>
                <p className='max-w-md text-[14px] text-neutral-500'>
                  {!writer ? t('Nothing has started here yet.') : type === 'period' ? t('Excel or CSV. Ebox finds the columns and checks everyone.') : type === 'dates' ? t('Drop them here, or just say it. Ebox finds the dates.') : type === 'assets' || type === 'budget' ? t('Excel or CSV. Ebox finds the columns, you confirm once.') : type === 'production' ? t('Drop your Excel sheets of orders, parts lists, and stock. Ebox finds the columns and asks only what they do not say.') : type === 'learning' ? t('Slides, documents, or photos of a manual. Ebox improves them, you hand them out.') : type === 'away' && manager ? t('Say it in one sentence. To count days left, bring the balances from Excel.') : t('One sentence is enough. Ebox prepares the rest.')}
                </p>
                {writer && (
                  <div className='mt-4 flex flex-wrap justify-center gap-2'>
                    {takesFiles && (
                      <Button variant='primary' disabled={dropped} onClick={pick}>
                        {dropped ? <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' /> : <UploadSimple size={16} className='mr-1.5' />}
                        {type === 'period' ? t('Choose the payroll sheet') : type === 'away' ? t('Bring the balances') : t('Choose files')}
                      </Button>
                    )}
                    <Button variant={takesFiles ? 'secondary' : 'primary'} onClick={say}>
                      {t('Tell Ebox')}
                    </Button>
                    {type === 'production' && manager && <Button onClick={() => setPanel({ kind: 'sources' })}>{t('Connect your ERP or MES')}</Button>}
                    {mailbox?.eligible && !mailbox.mailbox && manager && <Button onClick={() => setTab('mailbox')}>{t('Connect the résumé mailbox')}</Button>}
                  </div>
                )}
              </section>
            ) : denied ? (
              <OwnPay spaceId={spaceId} />
            ) : production.view ? (
              <ProductionDesk spaceId={spaceId} meId={props.me.id} view={production.view} onView={production.setView} onPick={pick} onSources={() => setPanel({ kind: 'sources' })} />
            ) : (
              <section className={`${CARD} p-5 transition-colors md:p-6 ${dropping ? 'border-[#0a7cff] bg-[#0a7cff]/[0.04]' : ''}`}>
                {type === 'period' && run ? (
                  <PeriodVisual {...visual} run={run} runs={runs} onRun={setPicked} batch={batch} previous={previous} slips={slips} onSlip={(id) => setPanel({ kind: 'slip', id })} onImport={writer ? pick : undefined} />
                ) : type === 'funnel' ? (
                  <FunnelVisual {...visual} own={own} projects={projects} onProject={(id) => setPanel({ kind: 'project', id })} onAdd={writer ? (project) => setPanel({ kind: 'add', project }) : undefined} onRecord={openRecord} />
                ) : type === 'money' ? (
                  <MoneyVisual {...visual} />
                ) : type === 'dates' ? (
                  <DatesVisual {...visual} onRecord={openRecord} />
                ) : type === 'results' ? (
                  <ResultsVisual {...visual} tasks={pictured} spaceId={spaceId} stamp={stamp} onChanged={refresh} />
                ) : type === 'away' ? (
                  <AwayVisual {...visual} leave={office.leave} meId={props.me.id} />
                ) : type === 'learning' ? (
                  <LearningVisual {...visual} courses={office.courses} />
                ) : type === 'assets' ? (
                  <AssetsVisual {...visual} spaceId={spaceId} canCount={writer} onRecord={openRecord} onRecords={() => setTab('records')} onChanged={refresh} />
                ) : type === 'budget' ? (
                  <BudgetVisual {...visual} onRecord={openRecord} onRecords={() => setTab('records')} />
                ) : (
                  <ProgressVisual {...visual} />
                )}
              </section>
            )}
          </Reveal>
          </>)}

          {/* Kept on every tab: the headline counts what the queue holds, and a step can still be undone. */}
          <div hidden={at !== 'home'} className='min-w-0'>
            <Reveal index={2}>
              <DeskQueue
                spaceId={spaceId}
                state={state}
                me={props.me}
                model={props.model.value}
                tasks={tasks}
                yours={yours}
                running={running}
                payroll={imports ? { proposed: imports.batches.filter((item) => item.state === 'proposed'), slips } : undefined}
                held={held}
                onCount={setWaiting}
                onTake={take}
                onUndo={undo}
                onOpen={openTask}
                onOpenThread={props.onOpenThread}
                onOpenRecord={openRecord}
                onOpenSlip={(id) => setPanel({ kind: 'slip', id })}
                onChanged={refresh}
              />
            </Reveal>
          </div>

          {/* Positions lead a hiring desk's page already. */}
          {at === 'home' && type !== 'funnel' && projects.length > 0 && !denied && (
            <Reveal index={3}>
              <ProjectStrip spaceId={spaceId} me={props.me} onOpenThread={props.onOpenThread} model={props.model.value} stages={definition.stages} roles={definition.roles} people={people} canWrite={writer} hiring={false} />
            </Reveal>
          )}

          {at === 'home' && <DeskRules spaceId={spaceId} onRules={props.onRules} />}

          {at === 'home' && tasks.length > 0 && (
            <Reveal index={3}>
              <AllRecords state={state} tasks={tasks} statuses={statuses} onOpen={openTask} />
            </Reveal>
          )}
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
              voice={{ dictation: props.me.voice.dictation, space: spaceId, onCall: props.onCall }}
              people={people.filter((person) => person.user_id !== props.me.id).map((person) => ({ id: person.user_id, name: person.name, handle: person.username }))}
              placeholder={definition.dashboard?.example ? t('For example: {{example}}', { example: t(definition.dashboard.example) }) : t('Ask Ebox, or @ a teammate to message them')}
            />
          )}
        </div>
      </div>

      {face && <FaceToFace spaceId={spaceId} onClose={() => setFace(false)} onSaved={refresh} />}
      {panel?.kind === 'sources' && !production.view && (
        <Sheet label={t('Connected systems')} onClose={closePanel}>
          <div className='grid gap-5 px-5 pt-4 pb-6'>
            <h2 className='pr-8 text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{t('Connected systems')}</h2>
            <DeskSystems systems={systems} onCenter={props.onConnections} />
          </div>
        </Sheet>
      )}
      {panel?.kind === 'sources' && production.view && (
        <Sheet label={t('Where the numbers come from')} onClose={closePanel} wide>
          <ProductionSources spaceId={spaceId} view={production.view} onView={production.setView} systems={systems} reading={dropped} onPick={pick} onCenter={props.onConnections} />
        </Sheet>
      )}
      {panel && panel.kind !== 'sources' && (
        <DeskPanel
          panel={panel}
          state={state}
          tasks={tasks}
          statuses={statuses}
          space={spaceId}
          me={props.me}
          people={people}
          model={props.model.value}
          run={run}
          slips={slips}
          manager={manager}
          sections={props.sections}
          onPanel={setPanel}
          onClose={closePanel}
          onTake={take}
          onOpenThread={props.onOpenThread}
          onImport={pick}
          onChanged={refresh}
          key={panel.kind === 'list' ? panel.title : `${panel.kind}:${'id' in panel ? panel.id : ''}`}
        />
      )}
    </div>
  )
}

const EMPTY: BoxState = {
  version: 0,
  definition: { title: '', privacy: 'space', stages: [], fields: [], roles: [], actions: [], remind_days: [] },
  role: null,
  my_roles: [],
  tasks: [],
  draft: null,
  history: [],
  knowledge: [],
  supersessions: [],
  files: [],
  file_count: 0,
  records: [],
  upcoming: [],
  imports: [],
  repeats: [],
}

/** Where the picture's figures come from, and whether that still works. */
function Source(props: { label: string; tone?: string; title?: string; onClick?: () => void }) {
  const body = (
    <>
      <span className={`size-2 shrink-0 rounded-full ${props.tone ?? 'bg-emerald-500'}`} />
      {props.label}
    </>
  )
  const look = 'inline-flex min-h-8 items-center gap-1.5 text-[13px] text-neutral-500'
  return props.onClick ? (
    <button type='button' title={props.title} onClick={props.onClick} className={`${look} t-hover -mx-2 rounded-lg px-2 [@media(hover:hover)]:hover:bg-ink/[0.05] [@media(hover:hover)]:hover:text-neutral-900`}>
      {body}
    </button>
  ) : (
    <span className={look}>{body}</span>
  )
}

/** Whatever the reader opened, beside the page. */
function DeskPanel(props: {
  panel: Exclude<Panel, { kind: 'sources' }>
  state: BoxState
  tasks: BoxTask[]
  statuses: Statuses
  space: string
  me: Me
  people: SpacePerson[]
  model: string
  run?: BoxTask
  slips: SpacePayslip[]
  manager: boolean
  sections: (section: SpaceSectionId) => ReactNode
  onPanel: (panel: Panel) => void
  onClose: () => void
  onTake: ComponentProps<typeof DeskQueue>['onTake']
  onOpenThread: (id: string) => void
  onImport: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { panel, state, space, onClose } = props
  const { definition } = state
  const writer = state.role !== 'viewer'
  switch (panel.kind) {
    case 'task': {
      const task = state.tasks.find((item) => item.thread_id === panel.id)
      return task ? (
        <Sheet label={task.title} onClose={onClose}>
          <TaskDetail
            spaceId={space}
            threadId={task.thread_id}
            definition={definition}
            stamp={`${task.version}:${task.updated_at}:${task.title}`}
            manager={props.manager}
            viewer={!writer}
            me={props.me}
            onBack={onClose}
            onOpenThread={props.onOpenThread}
            onChanged={props.onChanged}
            onTake={(step) => {
              props.onTake(step)
              onClose()
            }}
          />
        </Sheet>
      ) : null
    }
    case 'slip': {
      const slip = props.slips.find((item) => item.id === panel.id)
      return slip ? <SlipSheet slip={slip} run={props.run} me={props.me} model={props.model} people={props.people} onClose={onClose} onTake={props.onTake} onImport={props.onImport} /> : null
    }
    case 'record':
      return definition.records ? (
        <RecordSheet spaceId={space} state={state} recordId={panel.id} onClose={onClose} onChanged={props.onChanged} onOpenTask={(id) => props.onPanel({ kind: 'task', id })} />
      ) : null
    case 'project':
      return (
        <ProjectSheet spaceId={space} projectId={panel.id} me={props.me} stages={definition.stages} roles={definition.roles} people={props.people} model={props.model} canWrite={writer} onClose={onClose} onChanged={props.onChanged} onOpenThread={props.onOpenThread} />
      )
    case 'add':
      return <AddTasksSheet spaceId={space} project={panel.project} hiring={definition.dashboard?.type === 'funnel'} model={props.model} onClose={onClose} onAdded={props.onChanged} />
    case 'import':
      return <ImportSheet spaceId={space} file={panel.file} onClose={onClose} onDone={props.onChanged} />
    case 'list':
      return (
        <Sheet label={panel.title} onClose={onClose}>
          <h2 className='px-5 pr-12 pb-3 text-[17px] font-semibold text-neutral-950'>{panel.title}</h2>
          <TaskRows state={state} tasks={panel.ids.flatMap((id) => props.tasks.find((task) => task.thread_id === id) ?? [])} statuses={props.statuses} onOpen={(id) => props.onPanel({ kind: 'task', id })} />
        </Sheet>
      )
    case 'section':
      return (
        <Sheet label={t('People and settings')} onClose={onClose} wide>
          <div className='pt-8'>{props.sections(panel.section)}</div>
        </Sheet>
      )
    case 'repeats':
      return (
        <Sheet label={t('Repeating work')} onClose={onClose}>
          <h2 className='px-5 pr-12 pb-2 text-[17px] font-semibold text-neutral-950'>{t('Repeating work')}</h2>
          <ul className='px-5 pb-6'>
            {state.repeats
              .filter((item) => item.state === 'active')
              .map((item) => (
                <li key={item.id} className='flex items-center gap-3 border-t border-ink/[0.06] py-3 first:border-t-0'>
                  <span className='min-w-0 flex-1'>
                    <span className='block text-[14px] font-medium text-neutral-900'>
                      <TranslatedText text={item.title} />
                    </span>
                    <span className='block text-[12px] text-neutral-500 tabular-nums'>
                      {t(RHYTHM_WORDS[item.every])} · {t('next on {{date}}', { date: formatDay(item.next_on) })} · {item.assignee_name ?? t('Nobody assigned yet')}
                    </span>
                  </span>
                  {props.manager && (
                    <Button size='sm' onClick={() => void officeApi.decideRepeat(space, item.id, false).then(props.onChanged, (error: unknown) => toast.error(t(message(error))))}>
                      {t('Stop')}
                    </Button>
                  )}
                </li>
              ))}
          </ul>
        </Sheet>
      )
    case 'projects':
      return (
        <Sheet label={t('Projects')} onClose={onClose} wide>
          <div className='px-3 pt-8 pb-6'>
            <ProjectStrip spaceId={space} me={props.me} onOpenThread={props.onOpenThread} model={props.model} stages={definition.stages} roles={definition.roles} people={props.people} canWrite={writer} hiring={definition.dashboard?.type === 'funnel'} />
          </div>
        </Sheet>
      )
  }
}
