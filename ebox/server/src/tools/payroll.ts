import { defineTool } from '@earendil-works/pi-durable'

import { attachmentBytes } from '../attachments.ts'
import {
  confirmImport,
  getBatch,
  mappedColumns,
  mayRunPayroll,
  periodSummary,
  PayrollProblem,
  reportWhenSettled,
  startImport,
} from '../payslips.ts'
import type { BuiltPayslip } from '../payslips.ts'
import { fileByPath } from '../space-files.ts'
import type { Space } from '../spaces.ts'
import { db, participants } from '../store.ts'
import { grossFromNet, netFromGross, PayrollInputError, ROUNDING } from '../vn/payroll.ts'
import type { PayLine } from '../vn/payroll.ts'
import { PolicyGap } from '../vn/policy.ts'
import type { Region } from '../vn/policy.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })
const vnd = (value: number) => `${value.toLocaleString('vi-VN')} ₫`

const sourceText = (line: PayLine) =>
  line.sources.length === 0 ? '' : ` — ${line.sources.map((source) => `${source.document} <${source.url}>`).join('; ')}${line.verified ? '' : ' [nguồn chưa đối chiếu văn bản gốc]'}`

const slipLine = (slip: BuiltPayslip) =>
  `${slip.employee_code || '-'} ${slip.employee_name}: gross ${vnd(slip.gross)}, net ${vnd(slip.net)}; ${slip.checks.length === 0 ? 'nothing to check' : slip.checks.map((item) => `${item.label} ${item.ok ? 'ok' : `differs: expected ${vnd(item.expected)}, sheet ${vnd(item.actual)}`}`).join('; ')}`

/**
 * Vietnam payroll tools: the calculator, importing a payroll file the client
 * already has, and checking it. Every number comes from code; the model
 * explains them and never computes them.
 */
export function payrollTools(thread: { id: string; user_id: number; space_id: string }) {
  const space = () => db().prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE id = ?').get(thread.space_id) as Space
  const person = () => ({ id: thread.user_id, name: participants(thread.id).find((item) => item.user_id === thread.user_id)?.username ?? String(thread.user_id) })
  const allowed = () => mayRunPayroll(space(), thread.user_id)
  const refuse = () => text('Only this desk’s managers and people with the payroll or HR role run payroll imports here.', true)

  const calc = defineTool({
    name: 'vn_payroll_calc',
    description:
      'Compute Vietnam payroll for one employee and month: gross to net or net to gross, with each line (BHXH, BHYT, BHTN, PIT, employer contributions, union fee), its rate, base, caps and the legal source. ' +
      'Use it for every figure you state; never compute payroll yourself. Ask for nationality, tax residence, region and dependents when they matter and are unknown.',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['gross_to_net', 'net_to_gross'] },
        amount: { type: 'number', description: 'Gross pay, or the net pay wanted, in VND per month.' },
        period: { type: 'string', description: 'YYYY-MM' },
        region: { type: 'number', description: 'Minimum-wage region 1–4 (vùng I–IV) of the workplace.' },
        nationality: { type: 'string', enum: ['vn', 'foreign'] },
        resident: { type: 'boolean', description: 'Tax resident (183+ days or a regular home in Vietnam); true by default.' },
        dependents: { type: 'number' },
        non_taxable: { type: 'number', description: 'Exempt part of the gross pay, such as non-taxable allowances.' },
        contribution_salary: { type: 'number', description: 'Salary insurance is paid on; the gross pay when absent.' },
        insured: { type: 'boolean', description: 'False when the person is outside compulsory insurance, such as a foreigner on a contract under 12 months.' },
      },
      required: ['direction', 'amount', 'period', 'region', 'nationality'],
    } as const,
    replay: 'safe',
    execute: async (raw) => {
      const input = raw as {
        direction: string
        amount: number
        period: string
        region: number
        nationality: string
        resident?: boolean
        dependents?: number
        non_taxable?: number
        contribution_salary?: number
        insured?: boolean
      }
      try {
        const base = {
          period: String(input.period),
          region: Number(input.region) as Region,
          nationality: input.nationality === 'foreign' ? ('foreign' as const) : ('vn' as const),
          resident: input.resident ?? true,
          dependents: input.dependents ?? 0,
          ...(input.non_taxable !== undefined ? { non_taxable: input.non_taxable } : {}),
          ...(input.contribution_salary !== undefined ? { contribution_salary: input.contribution_salary } : {}),
          ...(input.insured !== undefined ? { insured: input.insured } : {}),
        }
        const slip = input.direction === 'net_to_gross' ? grossFromNet({ ...base, net: input.amount }) : netFromGross({ ...base, gross: input.amount })
        const paid = slip.contributions
        const lines = slip.lines.map((line) => `- [${line.group}] ${line.label}: ${vnd(line.amount)}${line.base !== undefined && line.group !== 'earning' ? ` on ${vnd(line.base)}` : ''}${sourceText(line)}`)
        const bands = slip.pit.bands.map((band) => `  ${vnd(band.from)}–${band.to === null ? '…' : vnd(band.to)} at ${band.rate_bp / 100}%: ${vnd(band.portion)} → ${vnd(band.amount)}`)
        return text(
          [
            `Period ${slip.period}, region ${base.region}, ${base.nationality === 'vn' ? 'Vietnamese' : 'foreign'}, ${base.resident ? 'tax resident' : 'non-resident'}, ${base.dependents} dependent(s).`,
            `Gross ${vnd(slip.gross)} → net ${vnd(slip.net)}. Employer cost ${vnd(slip.employer_cost)}.`,
            `Insurance salary ${vnd(paid.contribution_salary)}; BHXH/BHYT base ${vnd(paid.si_base)} (cap ${vnd(paid.si_cap)} = 20 × base salary ${vnd(paid.base_salary)}); BHTN base ${vnd(paid.ui_base)} (cap ${vnd(paid.ui_cap)} = 20 × regional minimum ${vnd(paid.minimum_wage)}).`,
            `PIT: taxable ${vnd(slip.pit.taxable_income)} − insurance ${vnd(slip.pit.insurance)} − self ${vnd(slip.pit.self_deduction)} − dependents ${vnd(slip.pit.dependent_deduction)} = assessable ${vnd(slip.pit.assessable)}.`,
            ...bands,
            'Lines:',
            ...lines,
            ...paid.notes.map((note) => `Note: ${note}`),
            `Rounding: ${ROUNDING}`,
          ].join('\n')
        )
      } catch (error) {
        if (error instanceof PayrollInputError || error instanceof PolicyGap) return text(error.message, true)
        throw error
      }
    },
  })

  const importFile = defineTool({
    name: 'payroll_import',
    description:
      'Start importing a payroll the client already ran, from a CSV or XLSX file in this desk’s folder, for one period. ' +
      'Returns the proposed column mapping and a preview with checks; nothing is saved as payslips yet. ' +
      'Show the person the mapping and ask them to confirm it with ask_user (or an artifact that waits), then call payroll_import_confirm with their corrections.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file’s path in the folder.' },
        period: { type: 'string', description: 'The pay period, YYYY-MM.' },
        region: { type: 'number', description: 'Minimum-wage region 1–4 for rows without one; 1 by default.' },
        nationality: { type: 'string', enum: ['vn', 'foreign'], description: 'For rows without a nationality; vn by default.' },
      },
      required: ['path', 'period'],
    } as const,
    replay: 'unsafe',
    execute: async ({ path, period, region, nationality }) => {
      if (!allowed()) return refuse()
      const file = fileByPath(thread.space_id, String(path))
      if (!file) return text('No such file in the folder.', true)
      try {
        const bytes = await attachmentBytes(file.attachment)
        const defaults = { region: ([1, 2, 3, 4].includes(Number(region)) ? Number(region) : 1) as Region, nationality: nationality === 'foreign' ? ('foreign' as const) : ('vn' as const) }
        const { batch, preview, skipped } = await startImport({
          space: space(),
          by: person(),
          period: String(period),
          file: { id: file.id, name: `${file.path} · v${file.version}`, bytes },
          defaults,
        })
        return text(
          [
            `Import ${batch.id} proposed for ${batch.period} from ${batch.source_file}: ${batch.row_count} rows under header row ${batch.header_row + 1}. Mapping by ${batch.mapping_source === 'model' ? 'the model, completed by header names' : 'header names'}:`,
            ...mappedColumns(batch).map((item) => `- ${item.field} ← column ${item.column} "${item.header}"`),
            `Columns not used: ${batch.headers.filter((_, index) => !Object.values(batch.mapping).flat().includes(index)).map((header) => `"${header}"`).join(', ') || 'none'}.`,
            'Preview:',
            ...preview.map((slip) => `- ${slipLine(slip)}`),
            ...(skipped.length > 0 ? [`Rows that will be skipped: ${skipped.slice(0, 10).map((item) => `row ${item.row} (${item.reason})`).join(', ')}${skipped.length > 10 ? ` and ${skipped.length - 10} more` : ''}.`] : []),
            'Nothing is saved yet. Ask the person to confirm or correct this mapping, then call payroll_import_confirm.',
          ].join('\n')
        )
      } catch (error) {
        if (error instanceof PayrollProblem) return text(error.message, true)
        throw error
      }
    },
  })

  const confirm = defineTool({
    name: 'payroll_import_confirm',
    description:
      'Save a proposed payroll import as the period’s payslips, after the person confirmed its mapping in their own reply to ask_user or an artifact; never on your own judgement. ' +
      'Give their corrections as mapping: field id to a column index or header text, or null to drop a field; other_earnings takes a list of every further column that adds to pay. Importing a period again replaces its payslips; the earlier batch stays in the history.',
    parameters: {
      type: 'object',
      properties: {
        batch_id: { type: 'string' },
        mapping: { type: 'object', description: 'Corrections only; fields left out keep the proposed column.' },
      },
      required: ['batch_id'],
    } as const,
    replay: 'unsafe',
    execute: async ({ batch_id, mapping }) => {
      if (!allowed()) return refuse()
      try {
        const result = confirmImport(space(), String(batch_id), person(), mapping)
        await reportWhenSettled(space(), result.batch, { id: person().id, username: person().name, group: '' }).catch((error: unknown) => console.error('payroll check report failed:', error))
        const summary = periodSummary(thread.space_id, result.batch.period)
        return text(
          `Saved ${result.payslips} payslips for ${result.batch.period}: total gross ${vnd(result.batch.total_gross)}, net ${vnd(result.batch.total_net)}, employer cost ${vnd(result.batch.total_employer_cost)}. ` +
            `${result.batch.discrepancies} payslip(s) differ from the calculator by more than 1.000 ₫; ${summary.unbound} are not yet linked to an employee account.` +
            (result.skipped.length > 0 ? ` Skipped rows: ${result.skipped.slice(0, 10).map((item) => `${item.row} (${item.reason})`).join(', ')}.` : '') +
            (result.batch.task_id ? ` This desk’s task for ${result.batch.period} now holds these figures${summary.open > 0 ? '; it waits in checking until a person settles each difference on the desk' : ' and the check report'}.` : '') +
            ' Use payroll_check for the details.'
        )
      } catch (error) {
        if (error instanceof PayrollProblem) return text(error.message, true)
        throw error
      }
    },
  })

  const checkPeriod = defineTool({
    name: 'payroll_check',
    description:
      'Summarize a period’s imported payslips in this desk: headcount, totals, and every difference from the Vietnam calculator above 1.000 ₫ with its reason. Report totals and counts in shared chat, not one person’s pay.',
    parameters: { type: 'object', properties: { period: { type: 'string', description: 'YYYY-MM' }, batch_id: { type: 'string', description: 'A proposed import to preview instead.' } }, required: ['period'] } as const,
    replay: 'safe',
    execute: async ({ period, batch_id }) => {
      if (!allowed()) return refuse()
      if (batch_id) {
        const batch = getBatch(thread.space_id, String(batch_id))
        if (!batch) return text('No such import.', true)
        if (batch.state === 'proposed') return text(`Import ${batch.id} is still waiting for the person to confirm its mapping.`)
      }
      const summary = periodSummary(thread.space_id, String(period))
      if (summary.headcount === 0) return text(`No payslips are imported for ${String(period)} in this desk.`)
      const details = summary.flagged.slice(0, 40).flatMap((slip) =>
        slip.checks
          .filter((item) => !item.ok)
          .map((item) => `- ${slip.employee_code || '-'} ${slip.employee_name} · ${item.label}: sheet ${vnd(item.actual)}, expected ${vnd(item.expected)} (difference ${vnd(item.actual - item.expected)}). ${item.reason}`)
      )
      return text(
        [
          `${summary.period}: ${summary.headcount} payslips, gross ${vnd(summary.total_gross)}, net ${vnd(summary.total_net)}, employer cost ${vnd(summary.total_employer_cost)}.`,
          `${summary.discrepancies} payslip(s) with differences above 1.000 ₫${summary.by_check.length > 0 ? `: ${summary.by_check.map((item) => `${item.label} ${item.count} (net difference ${vnd(item.difference)})`).join('; ')}` : ''}.`,
          `${summary.unbound} payslip(s) are not linked to an employee account.`,
          ...details,
          ...(summary.flagged.length > 40 ? [`…and ${summary.flagged.length - 40} more payslips.`] : []),
        ].join('\n')
      )
    },
  })

  return [calc, importFile, confirm, checkPeriod]
}
