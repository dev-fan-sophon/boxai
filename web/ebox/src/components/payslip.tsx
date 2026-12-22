import { CheckCircle, WarningCircle } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import type { PayslipData, PayslipGroup, SpacePayslip } from '../api-payroll'
import { formatAmount } from '../format'
import { MOTION, ease } from '../motion'
import { reduced } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * Payslips imported from a client's own payroll: one person's month as a
 * ring of take-home against deductions and tax, with what the employer pays
 * beside it; and a figure that differs from the Vietnam calculator, next to
 * what the rules give.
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
      <span className='font-medium'>
        <TranslatedText text={check.label} />
      </span>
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
      <div className='grid gap-x-6 gap-y-3 sm:grid-cols-[repeat(2,minmax(0,1fr))]'>
        {GROUPS.map((group) => {
          const lines = payslip.lines.filter((line) => line.group === group)
          if (lines.length === 0) return null
          return (
            <section key={group} className='grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1'>
              <h4 className='flex items-center gap-1.5 text-[12px] font-semibold text-neutral-700'>
                <span className={`size-2 rounded-full ${TONE[group].dot}`} />
                {groupLabel[group]}
              </h4>
              <ul className='grid grid-cols-[minmax(0,1fr)] gap-0.5 text-[12px] text-neutral-600'>
                {lines.map((line, index) => (
                  <li key={`${line.label}-${index}`} className='flex gap-2'>
                    <span className='line-clamp-2 min-w-0 flex-1' title={line.label}>
                      <TranslatedText text={line.label} />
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

/** Whether a payslip differs from the rules and nobody has said it is right. */
export const unsettled = (slip: SpacePayslip) => slip.accepted_by === null && slip.checks.some((check) => !check.ok)

/** One figure in the sheet against what the rules give, as two bars on one scale. */
export function SlipGap(props: { check: PayslipData['checks'][number] }) {
  const { t } = useTranslation()
  const { check } = props
  const whole = Math.max(check.actual, check.expected, 1)
  return (
    <div className='grid max-w-md grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-[13px]'>
      {[
        { key: 'sheet', label: t('In the sheet'), value: check.actual, tone: 'bg-amber-500' },
        { key: 'rules', label: t('By the rules'), value: check.expected, tone: 'bg-[#0a7cff]' },
      ].map((row) => (
        <Fragment key={row.key}>
          <span className='text-neutral-500'>{row.label}</span>
          <span className='h-2.5 rounded-full bg-ink/[0.05]' aria-hidden>
            <span className={`box-bar block h-full rounded-full ${row.tone}`} style={{ width: `${(Math.max(0, row.value) / whole) * 100}%` }} />
          </span>
          <span className='text-right font-medium text-neutral-900 tabular-nums'>{money(row.value)}</span>
        </Fragment>
      ))}
      {check.reason && (
        <p className='col-span-3 text-neutral-500'>
          <TranslatedText text={check.reason} />
        </p>
      )}
    </div>
  )
}
