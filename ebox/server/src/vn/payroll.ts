import {
  BASE_SALARY,
  FAMILY_DEDUCTION,
  INSURANCE_FOREIGN,
  INSURANCE_VN,
  inForce,
  PIT_NON_RESIDENT_RATE,
  PIT_RESIDENT_BRACKETS,
  REGIONAL_MINIMUM_WAGE,
  SI_CAP_MULTIPLE,
  UI_CAP_MULTIPLE,
  UNION_FEE,
} from './policy.ts'
import type { PolicyEntry, PolicySource, Region } from './policy.ts'

/**
 * Vietnam payroll arithmetic for one employee and one month, in whole đồng.
 * Pure functions over the policy table: the period picks the rates in force
 * on its first day, and every line says which documents set it. Agents and
 * checks call these; a model never does the arithmetic itself.
 */

export const ROUNDING =
  'Each contribution and each PIT band is rounded to the nearest đồng, halves up; totals add the rounded lines.'

export type Nationality = 'vn' | 'foreign'

export type PayLine = {
  group: 'earning' | 'employee_deduction' | 'tax' | 'employer_cost'
  key: string
  label: string
  amount: number
  /** The rate applied, in basis points (1% = 100). */
  rate_bp?: number
  /** The amount the rate applies to. */
  base?: number
  sources: PolicySource[]
  verified: boolean
}

export class PayrollInputError extends Error {}

const MAX_AMOUNT = 1_000_000_000_000

/** n / d rounded to the nearest integer, halves up, for n >= 0 and d > 0. */
export function roundDiv(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d))
}

/** The first day of a 'YYYY-MM' period. */
export function periodDate(period: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new PayrollInputError(`period must be YYYY-MM, not ${JSON.stringify(period)}`)
  return `${period}-01`
}

function amount(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_AMOUNT) {
    throw new PayrollInputError(`${name} must be an amount in đồng from 0 to ${MAX_AMOUNT}`)
  }
  return Math.round(value)
}

function regionOf(value: unknown): Region {
  if (value === 1 || value === 2 || value === 3 || value === 4) return value
  throw new PayrollInputError('region must be 1, 2, 3 or 4 (vùng I–IV)')
}

const rated = (base: number, rate_bp: number) => roundDiv(base * rate_bp, 10_000)
const percent = (rate_bp: number) => `${(rate_bp / 100).toLocaleString('vi-VN')}%`
const facts = (...entries: PolicyEntry<unknown>[]) => ({
  sources: entries.flatMap((entry) => entry.sources),
  verified: entries.every((entry) => entry.verified),
})

export type ContributionInput = {
  period: string
  gross: number
  /** Salary insurance is paid on; the gross pay when absent. */
  contribution_salary?: number
  region: Region
  nationality: Nationality
  /** False for people outside compulsory insurance, such as a foreigner on a contract under 12 months. */
  insured?: boolean
}

export type Contributions = {
  period: string
  contribution_salary: number
  base_salary: number
  minimum_wage: number
  /** Cap and capped base for social and health insurance. */
  si_cap: number
  si_base: number
  /** Cap and capped base for unemployment insurance. */
  ui_cap: number
  ui_base: number
  employee: PayLine[]
  employer: PayLine[]
  employee_total: number
  employer_total: number
  notes: string[]
}

/** Compulsory insurance and the union fee for one month, with caps and the regional floor applied. */
export function contributions(input: ContributionInput): Contributions {
  const date = periodDate(input.period)
  const gross = amount(input.gross, 'gross')
  const salary = input.contribution_salary === undefined ? gross : amount(input.contribution_salary, 'contribution_salary')
  const region = regionOf(input.region)
  const foreign = input.nationality === 'foreign'
  if (!foreign && input.nationality !== 'vn') throw new PayrollInputError("nationality must be 'vn' or 'foreign'")
  const base = inForce(BASE_SALARY, date, 'base salary')
  const minimum = inForce(REGIONAL_MINIMUM_WAGE, date, 'regional minimum wage')
  const siMultiple = inForce(SI_CAP_MULTIPLE, date, 'social insurance cap')
  const uiMultiple = inForce(UI_CAP_MULTIPLE, date, 'unemployment insurance cap')
  const rates = inForce(foreign ? INSURANCE_FOREIGN : INSURANCE_VN, date, 'insurance rates')
  const union = inForce(UNION_FEE, date, 'union fee')
  const siCap = base.value * siMultiple.value
  const uiCap = minimum.value[region] * uiMultiple.value
  const siBase = Math.min(salary, siCap)
  const uiBase = Math.min(salary, uiCap)
  const result: Contributions = {
    period: input.period,
    contribution_salary: salary,
    base_salary: base.value,
    minimum_wage: minimum.value[region],
    si_cap: siCap,
    si_base: siBase,
    ui_cap: uiCap,
    ui_base: uiBase,
    employee: [],
    employer: [],
    employee_total: 0,
    employer_total: 0,
    notes: [],
  }
  if (input.insured === false) {
    result.notes.push('Not in compulsory insurance: no contributions and no union fee.')
    return result
  }
  if (salary > siCap) result.notes.push(`Social and health insurance stop at the cap of ${siCap} (${siMultiple.value} × base salary ${base.value}).`)
  if (salary > uiCap && !foreign) result.notes.push(`Unemployment insurance stops at the cap of ${uiCap} (${uiMultiple.value} × region ${region} minimum wage ${minimum.value[region]}).`)
  if (salary < minimum.value[region]) result.notes.push(`The contribution salary is below the region ${region} minimum wage of ${minimum.value[region]}.`)
  if (foreign) result.notes.push('Unemployment insurance covers Vietnamese citizens only, so a foreign employee and the employer pay none.')
  const siFacts = facts(rates, base, siMultiple)
  const uiFacts = facts(rates, minimum, uiMultiple)
  const line = (group: PayLine['group'], key: string, label: string, rate_bp: number, lineBase: number, source: { sources: PolicySource[]; verified: boolean }): PayLine => ({
    group,
    key,
    label: `${label} (${percent(rate_bp)})`,
    amount: rated(lineBase, rate_bp),
    rate_bp,
    base: lineBase,
    ...source,
  })
  const { employee, employer } = rates.value
  result.employee.push(line('employee_deduction', 'bhxh', 'BHXH', employee.bhxh, siBase, siFacts))
  result.employee.push(line('employee_deduction', 'bhyt', 'BHYT', employee.bhyt, siBase, siFacts))
  if (employee.bhtn > 0) result.employee.push(line('employee_deduction', 'bhtn', 'BHTN', employee.bhtn, uiBase, uiFacts))
  result.employer.push(line('employer_cost', 'employer_sickness_maternity', 'BHXH ốm đau, thai sản', employer.sickness_maternity, siBase, siFacts))
  result.employer.push(line('employer_cost', 'employer_accident', 'BHXH tai nạn lao động, bệnh nghề nghiệp', employer.accident, siBase, siFacts))
  result.employer.push(line('employer_cost', 'employer_retirement', 'BHXH hưu trí, tử tuất', employer.retirement, siBase, siFacts))
  result.employer.push(line('employer_cost', 'employer_bhyt', 'BHYT', employer.bhyt, siBase, siFacts))
  if (employer.bhtn > 0) result.employer.push(line('employer_cost', 'employer_bhtn', 'BHTN', employer.bhtn, uiBase, uiFacts))
  result.employer.push(line('employer_cost', 'union_fee', 'Kinh phí công đoàn', union.value, siBase, facts(union, base, siMultiple)))
  result.employee_total = result.employee.reduce((sum, item) => sum + item.amount, 0)
  result.employer_total = result.employer.reduce((sum, item) => sum + item.amount, 0)
  return result
}

export type PitInput = {
  period: string
  /** Income subject to PIT this month: gross pay minus exempt items such as non-taxable allowances. */
  taxable_income: number
  /** Employee compulsory insurance deducted before tax; residents only. */
  insurance?: number
  dependents: number
  resident: boolean
}

export type PitBand = { from: number; to: number | null; rate_bp: number; portion: number; amount: number }

export type Pit = {
  resident: boolean
  taxable_income: number
  insurance: number
  self_deduction: number
  dependent_deduction: number
  dependents: number
  /** Thu nhập tính thuế: what the rates apply to. */
  assessable: number
  bands: PitBand[]
  tax: number
  line: PayLine
}

/** Personal income tax on one month's employment income. */
export function pit(input: PitInput): Pit {
  const date = periodDate(input.period)
  const taxable = amount(input.taxable_income, 'taxable_income')
  const insurance = input.insurance === undefined ? 0 : amount(input.insurance, 'insurance')
  if (!Number.isInteger(input.dependents) || input.dependents < 0 || input.dependents > 20) throw new PayrollInputError('dependents must be a whole number from 0 to 20')
  if (!input.resident) {
    const rate = inForce(PIT_NON_RESIDENT_RATE, date, 'non-resident PIT rate')
    const tax = rated(taxable, rate.value)
    return {
      resident: false,
      taxable_income: taxable,
      insurance: 0,
      self_deduction: 0,
      dependent_deduction: 0,
      dependents: input.dependents,
      assessable: taxable,
      bands: [{ from: 0, to: null, rate_bp: rate.value, portion: taxable, amount: tax }],
      tax,
      line: { group: 'tax', key: 'pit', label: `Thuế TNCN không cư trú (${percent(rate.value)})`, amount: tax, rate_bp: rate.value, base: taxable, ...facts(rate) },
    }
  }
  const brackets = inForce(PIT_RESIDENT_BRACKETS, date, 'PIT brackets')
  const family = inForce(FAMILY_DEDUCTION, date, 'family deduction')
  const dependentDeduction = family.value.dependent * input.dependents
  const assessable = Math.max(0, taxable - insurance - family.value.self - dependentDeduction)
  const bands: PitBand[] = []
  let from = 0
  for (const bracket of brackets.value) {
    if (assessable <= from) break
    const top = bracket.upto === null ? assessable : Math.min(assessable, bracket.upto)
    const portion = top - from
    bands.push({ from, to: bracket.upto, rate_bp: bracket.rate_bp, portion, amount: rated(portion, bracket.rate_bp) })
    if (bracket.upto === null) break
    from = bracket.upto
  }
  const tax = bands.reduce((sum, band) => sum + band.amount, 0)
  return {
    resident: true,
    taxable_income: taxable,
    insurance,
    self_deduction: family.value.self,
    dependent_deduction: dependentDeduction,
    dependents: input.dependents,
    assessable,
    bands,
    tax,
    line: { group: 'tax', key: 'pit', label: 'Thuế TNCN (biểu lũy tiến)', amount: tax, base: assessable, ...facts(brackets, family) },
  }
}

export type PayInput = Omit<ContributionInput, 'gross'> & {
  /** Exempt part of the gross pay, such as non-taxable allowances. */
  non_taxable?: number
  dependents?: number
  /** Tax residence; residents unless said otherwise. */
  resident?: boolean
}

export type Payslip = {
  period: string
  gross: number
  non_taxable: number
  contributions: Contributions
  pit: Pit
  net: number
  employer_cost: number
  lines: PayLine[]
  rounding: string
}

/** Net pay and employer cost from gross pay. */
export function netFromGross(input: PayInput & { gross: number }): Payslip {
  const gross = amount(input.gross, 'gross')
  const nonTaxable = input.non_taxable === undefined ? 0 : amount(input.non_taxable, 'non_taxable')
  if (nonTaxable > gross) throw new PayrollInputError('non_taxable cannot exceed gross')
  const resident = input.resident ?? true
  const paid = contributions({ ...input, gross })
  const tax = pit({
    period: input.period,
    taxable_income: gross - nonTaxable,
    insurance: resident ? paid.employee_total : 0,
    dependents: input.dependents ?? 0,
    resident,
  })
  const earnings: PayLine[] = [{ group: 'earning', key: 'taxable_pay', label: 'Thu nhập chịu thuế', amount: gross - nonTaxable, sources: [], verified: true }]
  if (nonTaxable > 0) earnings.push({ group: 'earning', key: 'non_taxable_pay', label: 'Khoản không chịu thuế', amount: nonTaxable, sources: [], verified: true })
  return {
    period: input.period,
    gross,
    non_taxable: nonTaxable,
    contributions: paid,
    pit: tax,
    net: gross - paid.employee_total - tax.tax,
    employer_cost: gross + paid.employer_total,
    lines: [...earnings, ...paid.employee, tax.line, ...paid.employer],
    rounding: ROUNDING,
  }
}

/** What the employer pays for one employee: gross pay plus its contributions and the union fee. */
export function employerCost(input: ContributionInput): { gross: number; lines: PayLine[]; employer_total: number; employer_cost: number } {
  const gross = amount(input.gross, 'gross')
  const paid = contributions(input)
  return { gross, lines: paid.employer, employer_total: paid.employer_total, employer_cost: gross + paid.employer_total }
}

/**
 * The smallest gross pay whose net pay reaches `net`. Rounding can leave the
 * net a đồng or two above the target; the payslip shows the exact figures.
 */
export function grossFromNet(input: PayInput & { net: number }): Payslip {
  const target = amount(input.net, 'net')
  const nonTaxable = input.non_taxable === undefined ? 0 : amount(input.non_taxable, 'non_taxable')
  const at = (gross: number) => netFromGross({ ...input, gross })
  let low = Math.max(target, nonTaxable)
  let high = Math.min(MAX_AMOUNT, target * 4 + nonTaxable + 1_000_000)
  if (at(high).net < target) throw new PayrollInputError('no gross pay up to the limit reaches that net pay')
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (at(middle).net >= target) high = middle
    else low = middle + 1
  }
  return at(low)
}
