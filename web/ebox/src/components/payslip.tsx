import { CaretDown, CheckCircle, ClockCounterClockwise, FileXls, UsersThree, WarningCircle } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError } from '../api'
import { payrollApi } from '../api-payroll'
import type { PayrollBatch as Batch, PayslipData, PayslipGroup, SpacePayslip } from '../api-payroll'
import { formatAmount, formatTime } from '../format'
import { MOTION, ease } from '../motion'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'
import { SubtleNumber } from './subtle-number'
import { reduced } from './tracker-row'

/**
 * Payslips imported from a client's own payroll: one person's month as a
 * ring of take-home against deductions and tax, with what the employer pays
 * beside it; and a desk's batch at a glance, with the figures that differ
 * from the Vietnam calculator one tap away.
 */

const money = (amount: number) => `${formatAmount(Math.round(amount))} ₫`

const TONE: Record<PayslipGroup, { color: string; dot: string }> = {
  earning: { color: '#10b981', dot: 'bg-emerald-500' },
  employee_deduction: { color: '#f59e0b', dot: 'bg-amber-500' },
  tax: { color: '#f43f5e', dot: 'bg-rose-500' },
  employer_cost: { color: '#8b5cf6', dot: 'bg-violet-500' },
}
const GROUPS: PayslipGroup[] = ['earning', 'employee_deduction', 'tax', 'employer_cost']

const sum = (payslip: PayslipData, group: PayslipGroup) =>
  payslip.lines.filter((line) => line.group === group).reduce((total, line) => total + Math.abs(line.amount), 0)

/** Take-home, deductions and tax as one ring over the gross pay. */
function PayRing(props: { net: number; deductions: number; tax: number; period: string }) {
  const { t } = useTranslation()
  const quiet = reduced()
  const whole = Math.max(props.net + props.deductions + props.tax, 1)
  const radius = 52
  const circumference = 2 * Math.PI * radius
  const parts = [
    { key: 'net', value: props.net, color: TONE.earning.color },
    { key: 'deductions', value: props.deductions, color: TONE.employee_deduction.color },
    { key: 'tax', value: props.tax, color: TONE.tax.color },
  ]
  let offset = 0
  return (
    <div className='relative mx-auto size-40 shrink-0'>
      <svg viewBox='0 0 128 128' className='size-40 -rotate-90' aria-hidden>
        <circle cx='64' cy='64' r={radius} fill='none' strokeWidth='14' className='stroke-ink/[0.06]' />
        {parts.map((part) => {
          const length = (Math.max(0, part.value) / whole) * circumference
          const start = offset
          offset += length
          return (
            <motion.circle
              key={part.key}
              cx='64'
              cy='64'
              r={radius}
              fill='none'
              stroke={part.color}
              strokeWidth='14'
              strokeDasharray={`${length} ${circumference}`}
              initial={quiet ? false : { strokeDashoffset: -start + length }}
              animate={{ strokeDashoffset: -start }}
              transition={ease(MOTION.chart, quiet)}
            />
          )
        })}
      </svg>
      <div className='absolute inset-0 grid place-content-center text-center'>
        <span className='text-[11px] text-neutral-500'>{t('Take-home')}</span>
        <span className='text-[17px] font-semibold text-neutral-900 tabular-nums'>{formatAmount(Math.round(props.net))}</span>
        <span className='text-[11px] text-neutral-500'>₫ · {props.period}</span>
      </div>
    </div>
  )
}

/** A horizontal bar of parts, each its share of the whole. */
function StackedBar(props: { parts: { key: string; value: number; color: string; label: string }[] }) {
  const quiet = reduced()
  const whole = Math.max(props.parts.reduce((total, part) => total + Math.max(0, part.value), 0), 1)
  return (
    <div className='flex h-3 w-full overflow-hidden rounded-full bg-ink/[0.06]' role='img' aria-label={props.parts.map((part) => `${part.label} ${money(part.value)}`).join(', ')}>
      {props.parts.map((part) => (
        <motion.span
          key={part.key}
          className='h-full'
          style={{ background: part.color }}
          initial={quiet ? false : { width: 0 }}
          animate={{ width: `${(Math.max(0, part.value) / whole) * 100}%` }}
          transition={ease(MOTION.chart, quiet)}
        />
      ))}
    </div>
  )
}

/** One check as a badge: green when the sheet matches the calculator, amber with both figures when it does not. */
function CheckBadge(props: { check: PayslipData['checks'][number] }) {
  const { t } = useTranslation()
  const { check } = props
  return (
    <li
      title={check.reason}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] ${check.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}
    >
      {check.ok ? <CheckCircle size={13} weight='fill' /> : <WarningCircle size={13} weight='fill' />}
      <span className='font-medium'>{check.label}</span>
      {!check.ok && <span className='tabular-nums'>· {t('Expected {{expected}}, sheet {{actual}}', { expected: money(check.expected), actual: money(check.actual) })}</span>}
    </li>
  )
}

/** One person's payslip for a month. */
export function Payslip(props: { payslip: PayslipData }) {
  const { t } = useTranslation()
  const { payslip } = props
  const deductions = sum(payslip, 'employee_deduction')
  const tax = sum(payslip, 'tax')
  const employer = sum(payslip, 'employer_cost')
  const groupLabel: Record<PayslipGroup, string> = {
    earning: t('Earnings'),
    employee_deduction: t('Employee deductions'),
    tax: t('Personal income tax'),
    employer_cost: t('Employer contributions'),
  }
  const failing = payslip.checks.filter((check) => !check.ok)
  return (
    <article className='grid gap-4 rounded-3xl border border-ink/[0.07] bg-surface/85 p-4 md:p-5'>
      <header className='flex flex-wrap items-baseline gap-x-2 gap-y-0.5'>
        <h3 className='text-[15px] font-semibold text-neutral-900'>{payslip.employee_name}</h3>
        {payslip.employee_code && <span className='text-[12px] text-neutral-500'>{payslip.employee_code}</span>}
        <span className='ml-auto text-[12px] text-neutral-500 tabular-nums'>{payslip.period}</span>
      </header>
      <div className='grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center'>
        <PayRing net={payslip.net} deductions={deductions} tax={tax} period={payslip.period} />
        <div className='grid gap-3'>
          <ul className='grid gap-1 text-[13px]'>
            {[
              { key: 'net', label: t('Take-home'), value: payslip.net, dot: TONE.earning.dot },
              { key: 'deductions', label: t('Employee deductions'), value: deductions, dot: TONE.employee_deduction.dot },
              { key: 'tax', label: t('Personal income tax'), value: tax, dot: TONE.tax.dot },
            ].map((part) => (
              <li key={part.key} className='flex items-center gap-2'>
                <span className={`size-2.5 rounded-full ${part.dot}`} />
                <span className='flex-1 text-neutral-600'>{part.label}</span>
                <span className='font-medium text-neutral-900 tabular-nums'>{money(part.value)}</span>
              </li>
            ))}
            <li className='flex items-center gap-2 border-t border-ink/[0.06] pt-1'>
              <span className='size-2.5' />
              <span className='flex-1 text-neutral-600'>{t('Gross pay')}</span>
              <span className='font-semibold text-neutral-900 tabular-nums'>{money(payslip.gross)}</span>
            </li>
          </ul>
          <div className='grid gap-1.5 rounded-2xl bg-ink/[0.03] p-3'>
            <div className='flex items-baseline gap-2 text-[13px]'>
              <span className='flex-1 text-neutral-600'>{t('Employer cost')}</span>
              <span className='font-semibold text-neutral-900 tabular-nums'>{money(payslip.gross + employer)}</span>
            </div>
            <StackedBar
              parts={[
                { key: 'gross', value: payslip.gross, color: '#0ea5e9', label: t('Gross pay') },
                { key: 'employer', value: employer, color: TONE.employer_cost.color, label: t('Employer contributions') },
              ]}
            />
            <div className='flex justify-between text-[11px] text-neutral-500 tabular-nums'>
              <span>
                <span className='mr-1 inline-block size-2 rounded-full bg-sky-500' />
                {money(payslip.gross)}
              </span>
              <span>
                <span className='mr-1 inline-block size-2 rounded-full bg-violet-500' />+{money(employer)}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        {GROUPS.map((group) => {
          const lines = payslip.lines.filter((line) => line.group === group)
          if (lines.length === 0) return null
          return (
            <section key={group} className='grid content-start gap-1'>
              <h4 className='flex items-center gap-1.5 text-[12px] font-semibold text-neutral-700'>
                <span className={`size-2 rounded-full ${TONE[group].dot}`} />
                {groupLabel[group]}
              </h4>
              <ul className='grid gap-0.5 text-[12px] text-neutral-600'>
                {lines.map((line, index) => (
                  <li key={`${line.label}-${index}`} className='flex gap-2'>
                    <span className='min-w-0 flex-1 truncate' title={line.label}>
                      {line.label}
                    </span>
                    <span className='tabular-nums text-neutral-800'>{money(line.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
      {payslip.checks.length > 0 && (
        <footer className='grid gap-1.5'>
          <p className={`flex items-center gap-1 text-[12px] ${failing.length === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
            {failing.length === 0 ? <CheckCircle size={14} weight='fill' /> : <WarningCircle size={14} weight='fill' />}
            {failing.length === 0 ? t('Every check adds up') : t('Figures that differ: {{count}}', { count: failing.length })}
            <span className='text-neutral-400'>· {payslip.source_name}</span>
          </p>
          <ul className='flex flex-wrap gap-1'>
            {payslip.checks.map((check, index) => (
              <CheckBadge key={`${check.label}-${index}`} check={check} />
            ))}
          </ul>
        </footer>
      )}
    </article>
  )
}

function Stat(props: { icon?: ReactNode; label: string; value: ReactNode; tone?: string; onClick?: () => void; active?: boolean }) {
  const body = (
    <>
      <span className='flex items-center gap-1 text-[12px] text-neutral-500'>
        {props.icon}
        {props.label}
      </span>
      <span className={`text-[17px] font-semibold tabular-nums ${props.tone ?? 'text-neutral-900'}`}>{props.value}</span>
    </>
  )
  const look = `grid gap-0.5 rounded-2xl border p-3 text-left ${props.active ? 'border-amber-300 bg-amber-50' : 'border-ink/[0.07] bg-surface'}`
  return props.onClick ? (
    <button type='button' onClick={props.onClick} aria-pressed={props.active} className={`t-hover ${look} hover:bg-ink/[0.03] focus-visible:outline-2 focus-visible:outline-[#0a7cff]`}>
      {body}
    </button>
  ) : (
    <div className={look}>{body}</div>
  )
}

/** A proposed import: the column mapping Ebox read, for a person to confirm or discard. */
function ProposedBatch(props: { batch: Batch; onDone: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const { batch } = props
  const act = async (confirm: boolean) => {
    setBusy(true)
    try {
      if (confirm) {
        const result = await payrollApi.confirm(batch.space_id, batch.id)
        toast(t('Saved {{count}} payslips', { count: result.payslips }))
      } else {
        await payrollApi.discard(batch.space_id, batch.id)
      }
      props.onDone()
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const source = { model: t('Mapped by Ebox'), aliases: t('Mapped by header names'), person: t('Mapped by a person') }[batch.mapping_source]
  return (
    <section className='grid gap-3 rounded-3xl border border-amber-200 bg-amber-50/60 p-4'>
      <header className='flex flex-wrap items-center gap-2'>
        <FileXls size={18} className='text-amber-700' />
        <h3 className='text-[14px] font-semibold text-neutral-900'>{t('Import waiting for confirmation')}</h3>
        <span className='text-[12px] text-neutral-600'>
          {batch.period} · {t('{{rows}} rows from {{file}}', { rows: batch.row_count, file: batch.source_file })} · {source}
        </span>
      </header>
      <div>
        <h4 className='mb-1 text-[12px] font-semibold text-neutral-700'>{t('Column mapping')}</h4>
        <ul className='grid gap-x-4 gap-y-0.5 text-[12px] sm:grid-cols-2'>
          {batch.mapping.map((item) => (
            <li key={item.field} className='flex gap-2'>
              <span className='w-40 shrink-0 text-neutral-500'>{t(item.label)}</span>
              <span className='min-w-0 truncate font-medium text-neutral-800'>“{item.header}”</span>
            </li>
          ))}
        </ul>
      </div>
      <div className='flex gap-2'>
        <Button variant='primary' size='sm' disabled={busy} onClick={() => void act(true)}>
          {t('Confirm mapping')}
        </Button>
        <Button size='sm' disabled={busy} onClick={() => void act(false)}>
          {t('Discard')}
        </Button>
      </div>
    </section>
  )
}

/** One payslip row in a batch, opening into the full payslip. */
function SlipRow(props: { payslip: SpacePayslip; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const { payslip } = props
  const failing = payslip.checks.filter((check) => !check.ok).length
  const quiet = reduced()
  return (
    <li className='rounded-2xl border border-ink/[0.06] bg-surface'>
      <button type='button' onClick={props.onToggle} aria-expanded={props.open} className='flex w-full items-center gap-3 px-3 py-2 text-left'>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[13px] font-medium text-neutral-900'>{payslip.employee_name}</span>
          <span className='block text-[11px] text-neutral-500'>
            {payslip.employee_code}
            {payslip.user_id === null && ` · ${t('Not linked to an account')}`}
          </span>
        </span>
        <span className='hidden text-right text-[12px] text-neutral-500 tabular-nums sm:block'>{money(payslip.gross)}</span>
        <span className='w-28 text-right text-[13px] font-medium text-neutral-900 tabular-nums'>{money(payslip.net)}</span>
        {failing > 0 ? (
          <span className='inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 text-[12px] text-amber-800'>
            <WarningCircle size={12} weight='fill' />
            {failing}
          </span>
        ) : (
          <CheckCircle size={16} weight='fill' className='text-emerald-600' />
        )}
        <CaretDown size={14} className={`text-neutral-400 transition-[rotate] duration-(--motion-collapse) ease-out ${props.open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {props.open && (
          <motion.div
            initial={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={ease(MOTION.collapse, quiet)}
            className='overflow-hidden px-2 pb-2'
          >
            <Payslip payslip={payslip} />
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  )
}

/** A desk's payroll: the month's headcount and totals, its discrepancies, and the import history. */
export function PayrollBatch(props: { spaceId: string }) {
  const { t } = useTranslation()
  const [batches, setBatches] = useState<Batch[] | null | undefined>(undefined)
  const [problem, setProblem] = useState('')
  const [period, setPeriod] = useState<string | null>(null)
  const [payslips, setPayslips] = useState<SpacePayslip[]>([])
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(() => {
    payrollApi.batches(props.spaceId).then(
      (list) => {
        setBatches(list)
        setPeriod((current) => current ?? list.find((batch) => batch.state === 'confirmed')?.period ?? null)
      },
      (error: unknown) => {
        setBatches(null)
        setProblem(error instanceof ApiError && error.status === 403 ? t('Only this desk’s managers and payroll people see its payroll.') : t('Could not load payroll'))
      }
    )
  }, [props.spaceId, t])
  useEffect(load, [load])
  useEffect(() => {
    if (!period) return
    payrollApi.payslips(props.spaceId, period).then(setPayslips, () => setPayslips([]))
  }, [props.spaceId, period, batches])

  const current = useMemo(() => batches?.find((batch) => batch.state === 'confirmed' && batch.period === period), [batches, period])
  const periods = useMemo(() => [...new Set((batches ?? []).filter((batch) => batch.state === 'confirmed').map((batch) => batch.period))].sort().reverse(), [batches])
  const proposed = (batches ?? []).filter((batch) => batch.state === 'proposed')
  const shown = onlyFlagged ? payslips.filter((slip) => slip.checks.some((check) => !check.ok)) : payslips

  if (batches === undefined) return <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
  if (batches === null) return <p className='text-[13px] text-neutral-500'>{problem}</p>

  const stateLabel = { proposed: t('Waiting'), confirmed: t('Confirmed'), replaced: t('Replaced'), discarded: t('Discarded') }
  return (
    <div className='grid gap-4'>
      {proposed.map((batch) => (
        <ProposedBatch key={batch.id} batch={batch} onDone={load} />
      ))}
      {periods.length === 0 && proposed.length === 0 && <p className='text-[13px] text-neutral-500'>{t('No payroll imported yet. Ask Ebox to import your payroll file for a month.')}</p>}
      {periods.length > 0 && (
        <div className='flex flex-wrap gap-1' role='tablist' aria-label={t('Period')}>
          {periods.map((item) => (
            <button
              key={item}
              type='button'
              role='tab'
              aria-selected={item === period}
              onClick={() => {
                setPeriod(item)
                setOpen(null)
              }}
              className={`t-hover rounded-full px-3 py-1 text-[13px] tabular-nums ${item === period ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}
            >
              {item}
            </button>
          ))}
        </div>
      )}
      {current && (
        <>
          <div className='grid grid-cols-2 gap-2 md:grid-cols-5'>
            <Stat icon={<UsersThree size={13} />} label={t('Headcount')} value={<SubtleNumber value={current.headcount} />} />
            <Stat label={t('Total gross')} value={<SubtleNumber value={current.total_gross} format={money} />} />
            <Stat label={t('Total net')} value={<SubtleNumber value={current.total_net} format={money} />} tone='text-emerald-700' />
            <Stat label={t('Employer cost')} value={<SubtleNumber value={current.total_employer_cost} format={money} />} tone='text-violet-700' />
            <Stat
              icon={<WarningCircle size={13} />}
              label={t('Discrepancies')}
              value={<SubtleNumber value={current.discrepancies} />}
              tone={current.discrepancies > 0 ? 'text-amber-700' : 'text-emerald-700'}
              active={onlyFlagged}
              onClick={current.discrepancies > 0 ? () => setOnlyFlagged((value) => !value) : undefined}
            />
          </div>
          <div className='grid gap-1.5'>
            <StackedBar
              parts={[
                { key: 'net', value: current.total_net, color: TONE.earning.color, label: t('Total net') },
                { key: 'withheld', value: current.total_gross - current.total_net, color: TONE.employee_deduction.color, label: t('Employee deductions') },
                { key: 'employer', value: current.total_employer_cost - current.total_gross, color: TONE.employer_cost.color, label: t('Employer contributions') },
              ]}
            />
            <div className='flex flex-wrap gap-x-3 text-[11px] text-neutral-500'>
              <span><span className='mr-1 inline-block size-2 rounded-full bg-emerald-500' />{t('Total net')}</span>
              <span><span className='mr-1 inline-block size-2 rounded-full bg-amber-500' />{t('Employee deductions')} + {t('Personal income tax')}</span>
              <span><span className='mr-1 inline-block size-2 rounded-full bg-violet-500' />{t('Employer contributions')}</span>
            </div>
          </div>
          {(current.by_check ?? []).length > 0 && (
            <ul className='flex flex-wrap gap-1'>
              {current.by_check!.map((item) => (
                <li key={item.key} className='rounded-full bg-amber-50 px-2 py-0.5 text-[12px] text-amber-800'>
                  {item.label} · {item.count} · {money(item.difference)}
                </li>
              ))}
            </ul>
          )}
          <div className='flex items-center gap-2 text-[12px] text-neutral-500'>
            <span className='flex-1'>
              {current.source_file} · {current.confirmed_by_name ?? current.created_by_name}
            </span>
            {(current.unbound ?? 0) > 0 && <span>{t('Not linked to an account')}: {current.unbound}</span>}
            {current.discrepancies > 0 && (
              <button type='button' className='text-[#0a7cff]' onClick={() => setOnlyFlagged((value) => !value)}>
                {onlyFlagged ? t('Show all') : t('Only discrepancies')}
              </button>
            )}
          </div>
          <ul className='grid gap-1.5'>
            {shown.map((slip) => (
              <SlipRow key={slip.id} payslip={slip} open={open === slip.id} onToggle={() => setOpen((value) => (value === slip.id ? null : slip.id))} />
            ))}
          </ul>
        </>
      )}
      {batches.length > 0 && (
        <details className='text-[12px] text-neutral-600'>
          <summary className='flex cursor-pointer items-center gap-1 text-neutral-700'>
            <ClockCounterClockwise size={14} />
            {t('History')}
          </summary>
          <ul className='mt-2 grid gap-1'>
            {batches.map((batch) => (
              <li key={batch.id} className='flex flex-wrap gap-x-2'>
                <span className='tabular-nums font-medium text-neutral-800'>{batch.period}</span>
                <span>{stateLabel[batch.state]}</span>
                <span className='min-w-0 truncate'>{batch.source_file}</span>
                <span className='ml-auto text-neutral-400'>{formatTime(batch.confirmed_at ?? batch.created_at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
