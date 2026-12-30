import { BookOpenText, CalendarDots, GraduationCap, Cake, CheckCircle, Clock, Confetti, IdentificationCard, LockSimple, PencilSimple, Star, XCircle } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { openFile } from '../open-file'
import type { BoxField, FieldValue, Me } from '../api'
import { officeApi } from '../api-office'
import type { Course, LeaveDays } from '../api-office'
import { portalApi } from '../api-portal'
import { RULEBOOK_NAME } from '../api-rules'
import type { Celebration, ChangeRequest, Learning, MyRecord, Payslip, Portal } from '../api-portal'
import { formatAmount, formatDay, formatTime } from '../format'
import { DISTANCE, MOTION, ease, stagger } from '../motion'
import { useTranslatedMap } from '../translation'
import { Avatar } from './avatar'
import { wording } from './box'
import { Button } from './button'
import { FieldWords, isMissing, valueWords } from './field-value'
import { toast } from './liquid-glass/glass-toast'
import { LeaveBalance } from './office-visuals'
import { reduced } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * An employee's own page: this month's pay as a ring, their employee file with
 * a tap-to-ask-for-a-change on each value, what is worth reading from the
 * team's knowledge, and the birthdays and anniversaries coming up.
 */

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const money = (amount: number) => `${formatAmount(Math.round(amount))} ₫`

function Card(props: { title: string; icon: ReactNode; children: ReactNode; index: number; aside?: ReactNode }) {
  const quiet = reduced()
  return (
    <motion.section
      initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.base }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...ease(MOTION.reveal, quiet), delay: quiet ? 0 : stagger(props.index) }}
      className='rounded-3xl border border-ink/[0.07] bg-surface/85 p-4 md:p-5'
    >
      <header className='mb-3 flex items-center gap-2'>
        <span className='grid size-8 place-items-center rounded-xl bg-ink/[0.05] text-neutral-700'>{props.icon}</span>
        <h2 className='flex-1 text-[15px] font-semibold text-neutral-900'>{props.title}</h2>
        {props.aside}
      </header>
      {props.children}
    </motion.section>
  )
}

// ---------------------------------------------------------------------------
// Pay

const GROUP_TONE: Record<Payslip['lines'][number]['group'], string> = {
  earning: '#10b981',
  employee_deduction: '#f59e0b',
  tax: '#f43f5e',
  employer_cost: '#8b5cf6',
}

/** The month's pay as a ring: take-home against what insurance and tax take from the gross. */
function PayRing(props: { payslip: Payslip }) {
  const { t } = useTranslation()
  const { payslip } = props
  const deductions = payslip.lines.filter((line) => line.group === 'employee_deduction').reduce((sum, line) => sum + Math.abs(line.amount), 0)
  const tax = payslip.lines.filter((line) => line.group === 'tax').reduce((sum, line) => sum + Math.abs(line.amount), 0)
  const whole = Math.max(payslip.gross, payslip.net + deductions + tax, 1)
  const parts = [
    { label: t('Take-home'), value: payslip.net, color: GROUP_TONE.earning },
    { label: t('Insurance and deductions'), value: deductions, color: GROUP_TONE.employee_deduction },
    { label: t('Personal income tax'), value: tax, color: GROUP_TONE.tax },
  ]
  const radius = 52
  const circumference = 2 * Math.PI * radius
  let offset = 0
  const quiet = reduced()
  const lines = (group: Payslip['lines'][number]['group']) => payslip.lines.filter((line) => line.group === group)
  const allOk = payslip.checks.every((check) => check.ok)
  return (
    <div className='grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center'>
      <div className='relative mx-auto size-40'>
        <svg viewBox='0 0 128 128' className='size-40 -rotate-90'>
          <circle cx='64' cy='64' r={radius} fill='none' strokeWidth='14' className='stroke-ink/[0.06]' />
          {parts.map((part) => {
            const length = (part.value / whole) * circumference
            const dash = (
              <motion.circle
                key={part.label}
                cx='64'
                cy='64'
                r={radius}
                fill='none'
                stroke={part.color}
                strokeWidth='14'
                strokeLinecap='butt'
                strokeDasharray={`${length} ${circumference}`}
                initial={quiet ? false : { strokeDashoffset: -offset + length }}
                animate={{ strokeDashoffset: -offset }}
                transition={ease(MOTION.chart, quiet)}
              />
            )
            offset += length
            return dash
          })}
        </svg>
        <div className='absolute inset-0 grid place-content-center text-center'>
          <span className='text-[11px] text-neutral-500'>{t('Take-home')}</span>
          <span className='text-[17px] font-semibold text-neutral-900 tabular-nums'>{formatAmount(Math.round(payslip.net))}</span>
          <span className='text-[11px] text-neutral-500'>₫ · {payslip.period}</span>
        </div>
      </div>
      <div className='grid gap-2'>
        <ul className='grid gap-1'>
          {parts.map((part) => (
            <li key={part.label} className='flex items-center gap-2 text-[13px]'>
              <span className='size-2.5 rounded-full' style={{ background: part.color }} />
              <span className='flex-1 text-neutral-600'>{part.label}</span>
              <span className='font-medium text-neutral-900 tabular-nums'>{money(part.value)}</span>
            </li>
          ))}
          <li className='flex items-center gap-2 border-t border-ink/[0.06] pt-1 text-[13px]'>
            <span className='size-2.5' />
            <span className='flex-1 text-neutral-600'>{t('Gross pay')}</span>
            <span className='font-semibold text-neutral-900 tabular-nums'>{money(payslip.gross)}</span>
          </li>
        </ul>
        <details className='text-[12px] text-neutral-600'>
          <summary className='cursor-pointer text-[#0a7cff]'>{t('Every line')}</summary>
          {(['earning', 'employee_deduction', 'tax', 'employer_cost'] as const).map((group) =>
            lines(group).length === 0 ? null : (
              <ul key={group} className='mt-2 grid gap-0.5'>
                {lines(group).map((line) => (
                  <li key={`${group}-${line.label}`} className='flex gap-2'>
                    <span className='size-1.5 translate-y-1.5 rounded-full' style={{ background: GROUP_TONE[group] }} />
                    <span className='flex-1'><TranslatedText text={line.label} /></span>
                    <span className='tabular-nums'>{money(line.amount)}</span>
                  </li>
                ))}
              </ul>
            )
          )}
        </details>
        <p className={`flex items-center gap-1 text-[12px] ${allOk ? 'text-emerald-700' : 'text-amber-700'}`}>
          {allOk ? <CheckCircle size={14} weight='fill' /> : <Clock size={14} />}
          {allOk ? t('Every check adds up') : t('Some figures are being checked')} · {payslip.source_name}
        </p>
      </div>
    </div>
  )
}

function Pay() {
  const { t } = useTranslation()
  const [payslips, setPayslips] = useState<Payslip[] | null | undefined>(undefined)
  useEffect(() => {
    portalApi.payslips().then(setPayslips, () => setPayslips(null))
  }, [])
  if (payslips === undefined) return <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
  const latest = payslips?.slice().sort((a, b) => b.period.localeCompare(a.period))[0]
  if (!latest) return <p className='text-[13px] text-neutral-500'>{t('Your payslip shows here once payroll is done for the month.')}</p>
  return <PayRing payslip={latest} />
}

// ---------------------------------------------------------------------------
// Profile

function inputValue(value: FieldValue | undefined): string {
  if (value === undefined || isMissing(value) || typeof value === 'object') return ''
  return String(value)
}

/** One value of the person's file; tapping it asks HR to change it. */
function ProfileField(props: { mine: MyRecord; field: BoxField; request: ChangeRequest | undefined; onAsked: (request: ChangeRequest) => void }) {
  const { t } = useTranslation()
  const { field, mine } = props
  const value = mine.record.values[field.id]
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(inputValue(value))
  const [busy, setBusy] = useState(false)
  const secret = mine.private.includes(field.id)
  const waiting = props.request?.state === 'proposed' ? props.request : undefined
  const words = valueWords(field, value, t)
  const ask = async () => {
    setBusy(true)
    try {
      props.onAsked(await portalApi.requestChange(mine.space_id, mine.record.id, field.id, draft))
      setEditing(false)
      toast.success(t('Sent to HR for confirmation'))
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  if (field.type === 'file' || field.type === 'person') {
    return (
      <div className='rounded-2xl bg-ink/[0.03] px-3 py-2'>
        <p className='text-[11px] text-neutral-500'>{field.label}</p>
        <p className='truncate text-[14px] text-neutral-900'>{words ?? '—'}</p>
      </div>
    )
  }
  return (
    <div className={`t-hover rounded-2xl px-3 py-2 ${editing ? 'bg-[#0a7cff]/[0.07] ring-1 ring-[#0a7cff]/30' : 'bg-ink/[0.03] hover:bg-ink/[0.06]'}`}>
      <div className='flex items-center gap-1 text-[11px] text-neutral-500'>
        <span className='flex-1 truncate'>{field.label}</span>
        {secret && (
          <span title={t('Only you and the managers see this')}>
            <LockSimple size={11} weight='fill' />
          </span>
        )}
      </div>
      {editing ? (
        <form
          className='mt-1 flex items-center gap-1.5'
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
          }}
        >
          {field.type === 'select' ? (
            <select className='h-8 min-w-0 flex-1 rounded-lg border border-ink/[0.1] bg-surface px-2 text-[13px] text-neutral-900' value={draft} onChange={(event) => setDraft(event.target.value)}>
              <option value=''>{t('Choose')}</option>
              {(field.options ?? []).map((option, index) => (
                <option key={option} value={option}>
                  {field.option_labels?.[index] ?? option}
                </option>
              ))}
            </select>
          ) : (
            <input
              autoFocus
              className='h-8 min-w-0 flex-1 rounded-lg border border-ink/[0.1] bg-surface px-2 text-[13px] text-neutral-900 outline-none focus:border-[#0a7cff]'
              type={field.type === 'date' ? 'date' : 'text'}
              inputMode={field.type === 'number' ? 'decimal' : undefined}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          )}
          <Button size='sm' variant='primary' type='submit' disabled={busy || !draft.trim()}>
            {t('Ask')}
          </Button>
          <button type='button' aria-label={t('Cancel')} className='t-press t-press--icon rounded-full p-1 text-neutral-400 hover:text-neutral-700' onClick={() => setEditing(false)}>
            <XCircle size={18} />
          </button>
        </form>
      ) : (
        <button type='button' className='group flex w-full items-center gap-1 text-left' onClick={() => setEditing(true)} aria-label={t('Ask to change {{field}}', { field: field.label })}>
          <span className='min-w-0 flex-1 truncate text-[14px] text-neutral-900'>
            {words === mine.record.title ? words : <FieldWords field={field} value={value} />}
          </span>
          <PencilSimple size={13} className='shrink-0 text-neutral-400 opacity-0 transition-[opacity] duration-(--motion-hover-out) group-hover:opacity-100 group-hover:duration-(--motion-hover-in)' />
        </button>
      )}
      {waiting && !editing && (
        <p className='mt-1 flex items-center gap-1 text-[11px] text-amber-700'>
          <Clock size={11} />
          {t('Asked: {{value}}', { value: valueWords(field, waiting.value, t) ?? '' })}
        </p>
      )}
    </div>
  )
}

const STATE_LOOK: Record<ChangeRequest['state'], { label: string; tone: string }> = {
  proposed: { label: 'Waiting for HR', tone: 'bg-amber-50 text-amber-800' },
  confirmed: { label: 'Changed', tone: 'bg-emerald-50 text-emerald-800' },
  replaced: { label: 'Changed', tone: 'bg-emerald-50 text-emerald-800' },
  rejected: { label: 'Not changed', tone: 'bg-neutral-100 text-neutral-600' },
}

function Profile(props: { me: Me; records: MyRecord[]; requests: ChangeRequest[]; onAsked: (request: ChangeRequest) => void; onOpenSpace: (id: string) => void }) {
  const { t } = useTranslation()
  if (props.records.length === 0) {
    return (
      <div className='flex items-center gap-3 rounded-2xl bg-ink/[0.03] p-4'>
        <Avatar id={props.me.id} name={props.me.username} size='md' />
        <p className='text-[13px] text-neutral-600'>{t('Your employee file is not linked to your account yet. Ask HR to link it, then your details show here.')}</p>
      </div>
    )
  }
  return (
    <div className='grid gap-5'>
      {props.records.map((mine) => {
        const requests = props.requests.filter((request) => request.record_id === mine.record.id)
        return (
          <div key={mine.record.id} className='grid gap-3'>
            <div className='flex items-center gap-3'>
              <Avatar id={props.me.id} name={mine.record.title || props.me.username} size='md' ring />
              <div className='min-w-0 flex-1'>
                <p className='truncate text-[17px] font-semibold text-neutral-900'>{mine.record.title || props.me.username}</p>
                <button type='button' onClick={() => props.onOpenSpace(mine.space_id)} className='text-[12px] text-neutral-500 hover:text-[#0a7cff]'>
                  {mine.label} · <TranslatedText text={mine.space_name} /> #{mine.record.number}
                </button>
              </div>
            </div>
            <p className='text-[12px] text-neutral-500'>{t('Tap a value to ask for a change. HR confirms it.')}</p>
            <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
              {mine.fields.map((field) => (
                <ProfileField key={field.id} mine={mine} field={field} request={requests.find((request) => request.field === field.id)} onAsked={props.onAsked} />
              ))}
            </div>
            {requests.length > 0 && (
              <ul className='grid gap-1'>
                {requests.slice(0, 6).map((request) => {
                  const field = mine.fields.find((item) => item.id === request.field)
                  const look = STATE_LOOK[request.state]
                  return (
                    <li key={request.id} className='flex flex-wrap items-center gap-2 text-[12px] text-neutral-600'>
                      <span className={`rounded-md px-1.5 py-0.5 font-medium ${look.tone}`}>{t(look.label)}</span>
                      <span className='min-w-0 flex-1 truncate'>
                        {field?.label ?? request.field}: <FieldWords field={field} value={request.value} />
                      </span>
                      <span className='text-neutral-400'>{formatTime(request.created_at)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Learning and celebrations

/** Courses handed to this person: open one, then say it is done. */
function Courses(props: { items: Course[]; onChanged: (course: Course) => void }) {
  const { t } = useTranslation()
  const mark = async (course: Course, finished: boolean) => {
    try {
      await officeApi.markCourse(course.thread_id, finished)
      props.onChanged({ ...course, opened_at: course.opened_at ?? Date.now(), finished_at: finished ? Date.now() : course.finished_at })
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  return (
    <ul className='grid gap-2'>
      {props.items.map((course) => {
        const step = course.finished_at ? 2 : course.opened_at ? 1 : 0
        return (
          <li key={course.thread_id} className={`flex flex-wrap items-center gap-3 rounded-2xl p-3 ${step === 2 ? 'bg-emerald-500/[0.07]' : 'bg-ink/[0.03]'}`}>
            <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${step === 2 ? 'bg-emerald-500 text-white' : 'bg-violet-500/10 text-violet-700'}`}>
              {step === 2 ? <CheckCircle size={18} weight='fill' /> : <GraduationCap size={18} weight='duotone' />}
            </span>
            <span className='min-w-0 flex-1 basis-40'>
              <span className='block truncate text-[14px] font-medium text-neutral-900'>
                <TranslatedText text={course.title} />
              </span>
              <span className='block truncate text-[12px] text-neutral-500'>
                {step === 2 ? t('Finished {{day}}', { day: formatDay(new Date(course.finished_at!).toISOString().slice(0, 10)) }) : course.finish_by ? t('Finish by {{day}}', { day: formatDay(course.finish_by) }) : course.file_name}
              </span>
            </span>
            <button
              type='button'
              onClick={() => {
                openFile({ space: course.space_id, file: course.file_id })
                if (step === 0) void mark(course, false)
              }}
              className='t-press inline-flex min-h-8 items-center gap-1 rounded-xl border border-ink/[0.1] bg-surface px-3 text-[13px] font-medium text-neutral-800 hover:bg-ink/[0.03]'
            >
              {t('Open')}
            </button>
            {step === 1 && (
              <Button size='sm' variant='primary' onClick={() => void mark(course, true)}>
                {t('I finished it')}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Shelf(props: { items: Learning[]; onOpenSpace: (id: string) => void; onRules: () => void }) {
  const { t } = useTranslation()
  if (props.items.length === 0) return <p className='text-[13px] text-neutral-500'>{t('Your team’s policies and guides show here.')}</p>
  return (
    <ul className='-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2'>
      {props.items.map((item) => (
        <li key={item.file_id} className='w-56 shrink-0 snap-start'>
          <div className='flex h-full flex-col gap-2 rounded-2xl border border-ink/[0.07] bg-surface p-3'>
            <div className='flex items-center gap-1.5'>
              <span className='grid size-7 place-items-center rounded-lg bg-violet-50 text-violet-700'>
                <BookOpenText size={15} weight='duotone' />
              </span>
              {item.for_you && (
                <span className='inline-flex items-center gap-0.5 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800'>
                  <Star size={10} weight='fill' />
                  {t('For your role')}
                </span>
              )}
            </div>
            <p className='line-clamp-2 text-[13px] font-medium text-neutral-900'>{item.headline ? <TranslatedText text={item.headline} /> : item.name}</p>
            <p className='truncate text-[11px] text-neutral-500'><TranslatedText text={item.space_name} /> · {item.path}</p>
            <div className='mt-auto flex gap-1.5'>
              <button type='button' onClick={() => openFile({ space: item.space_id, file: item.file_id })} className='t-press inline-flex items-center gap-1 rounded-full bg-ink/[0.05] px-2.5 py-1 text-[12px] text-neutral-800 hover:bg-ink/[0.09]'>
                {t('Open')}
              </button>
              <button type='button' onClick={() => (item.space_name === RULEBOOK_NAME ? props.onRules() : props.onOpenSpace(item.space_id))} className='t-press rounded-full px-2.5 py-1 text-[12px] text-neutral-500 hover:bg-ink/[0.05]'>
                {item.space_name === RULEBOOK_NAME ? t('All rules') : t('In its Space')}
              </button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Celebrations(props: { items: Celebration[] }) {
  const { t } = useTranslation()
  if (props.items.length === 0) return <p className='text-[13px] text-neutral-500'>{t('No birthdays or work anniversaries in the next 30 days.')}</p>
  return (
    <ol className='relative grid gap-3 pl-5 before:absolute before:top-1 before:bottom-1 before:left-[7px] before:w-px before:bg-ink/[0.1]'>
      {props.items.map((item) => (
        <li key={`${item.kind}-${item.name}-${item.date}`} className='relative'>
          <span
            className={`absolute top-1 -left-5 grid size-[15px] place-items-center rounded-full ${item.kind === 'birthday' ? 'bg-rose-500' : 'bg-violet-500'} ${item.mine ? 'ring-4 ring-amber-300/60' : ''}`}
          />
          <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${item.mine ? 'bg-amber-50' : 'bg-ink/[0.03]'}`}>
            {item.kind === 'birthday' ? <Cake size={18} weight='duotone' className='text-rose-500' /> : <Confetti size={18} weight='duotone' className='text-violet-500' />}
            <div className='min-w-0 flex-1'>
              <p className='truncate text-[13px] font-medium text-neutral-900'>
                {item.mine ? t('You') : item.name}
                {' · '}
                {item.kind === 'birthday' ? t('Birthday') : t('{{count}} years at the company', { count: item.years ?? 0 })}
              </p>
              <p className='text-[11px] text-neutral-500'>{formatDay(item.date)}</p>
            </div>
            <span className='shrink-0 text-[12px] font-medium text-neutral-700'>{item.days === 0 ? t('Today') : t('In {{count}} days', { count: item.days })}</span>
          </div>
        </li>
      ))}
    </ol>
  )
}

export function MePage(props: { me: Me; /** The team's leave desk, when this person can open it. */ leaveDesk: string | undefined; onOpenSpace: (id: string) => void; onRules: () => void }) {
  const { t } = useTranslation()
  const { leaveDesk } = props
  const [courses, setCourses] = useState<Course[]>([])
  const [leave, setLeave] = useState<LeaveDays | null>(null)
  useEffect(() => {
    officeApi.myCourses().then(setCourses, () => undefined)
  }, [])
  useEffect(() => {
    if (leaveDesk) officeApi.leave(leaveDesk).then((overview) => setLeave(overview.me), () => undefined)
  }, [leaveDesk])
  const [portal, setPortal] = useState<Portal | null>(null)
  const load = useCallback(() => {
    portalApi.portal().then(setPortal, (error: unknown) => toast.error(t(message(error))))
  }, [t])
  useEffect(load, [load])
  const translate = useTranslatedMap(portal?.records.flatMap((mine) => [mine.label, ...mine.fields.flatMap((field) => [field.label, ...(field.options ?? [])])]) ?? [])
  const records = portal?.records.map((mine) => {
    const { tr, field } = wording(mine, translate)
    return { ...mine, label: tr(mine.label), fields: mine.fields.map(field) }
  })
  const asked = (request: ChangeRequest) =>
    setPortal((current) => (current ? { ...current, requests: [request, ...current.requests.filter((item) => !(item.record_id === request.record_id && item.field === request.field && item.state === 'proposed'))] } : current))

  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),2rem)] md:px-6'>
        <h1 className='px-1 text-[22px] font-semibold text-neutral-900'>{t('Hello, {{name}}', { name: portal?.records[0]?.record.title || props.me.username })}</h1>
        {portal === null ? (
          <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
        ) : (
          <>
            <Card index={0} title={t('This month’s pay')} icon={<span className='text-[15px] font-semibold'>₫</span>}>
              <Pay />
            </Card>
            {courses.length > 0 && (
              <Card index={1} title={t('My courses')} icon={<GraduationCap size={18} weight='duotone' />} aside={<span className='text-[13px] text-neutral-500 tabular-nums'>{courses.filter((course) => course.finished_at).length} / {courses.length}</span>}>
                <Courses items={courses} onChanged={(course) => setCourses((list) => list.map((item) => (item.thread_id === course.thread_id ? course : item)))} />
              </Card>
            )}
            {leave && leaveDesk && (
              <Card
                index={1}
                title={t('My leave')}
                icon={<CalendarDots size={18} weight='duotone' />}
                aside={
                  <Button size='sm' onClick={() => props.onOpenSpace(leaveDesk)}>
                    {t('Ask for leave')}
                  </Button>
                }
              >
                <LeaveBalance days={leave} />
              </Card>
            )}
            <Card index={1} title={t('My profile')} icon={<IdentificationCard size={18} weight='duotone' />}>
              <Profile me={props.me} records={records ?? []} requests={portal.requests} onAsked={asked} onOpenSpace={props.onOpenSpace} />
            </Card>
            <Card index={2} title={t('Worth knowing')} icon={<BookOpenText size={18} weight='duotone' />}>
              <Shelf items={portal.learning} onOpenSpace={props.onOpenSpace} onRules={props.onRules} />
            </Card>
            <Card index={3} title={t('Celebrations')} icon={<Cake size={18} weight='duotone' />}>
              <Celebrations items={portal.celebrations} />
            </Card>
          </>
        )}
      </div>
    </div>
  )
}
