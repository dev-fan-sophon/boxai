import { ApiError } from './api'

/**
 * Payslips imported from a client's own payroll, and a desk's payroll
 * batches, under /ebox-api like the rest of Ebox.
 */

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/ebox-api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: typeof init?.body === 'string' ? { 'content-type': 'application/json' } : undefined,
  })
  const body = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null
  if (!response.ok || !body?.success) throw new ApiError(body?.message || `request failed (${response.status})`, response.status)
  return body.data as T
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

export type PayslipGroup = 'earning' | 'employee_deduction' | 'tax' | 'employer_cost'
export type PayslipLine = { group: PayslipGroup; label: string; amount: number }
/** A check of an imported figure against the Vietnam calculator; `reason` is shown to the people who run payroll. */
export type PayslipCheck = { label: string; expected: number; actual: number; ok: boolean; reason?: string }
export type PayslipData = {
  id: string
  period: string
  space_id: string
  employee_name: string
  employee_code: string
  currency: 'VND'
  gross: number
  net: number
  lines: PayslipLine[]
  checks: PayslipCheck[]
  source_name: string
}
/** A payslip as a desk's payroll people see it: with the reasons and whose account it is linked to. */
export type SpacePayslip = PayslipData & { user_id: number | null; accepted_by: string | null; checks: (PayslipCheck & { reason: string })[] }

export type BatchState = 'proposed' | 'confirmed' | 'replaced' | 'discarded'
export type PayrollBatch = {
  id: string
  space_id: string
  period: string
  source_file: string
  state: BatchState
  header_row: number
  headers: string[]
  mapping: { field: string; label: string; column: number; header: string }[]
  mapping_source: 'model' | 'aliases' | 'person'
  row_count: number
  headcount: number
  total_gross: number
  total_net: number
  total_employer_cost: number
  discrepancies: number
  created_by_name: string
  created_at: number
  confirmed_by_name: string | null
  confirmed_at: number | null
  /** For a confirmed batch: payslips not yet linked to an account, and differences by check. */
  unbound?: number
  by_check?: { key: string; label: string; count: number; difference: number }[]
  /** For a confirmed batch: payslips whose differences nobody has settled. */
  open?: number
}

export const payrollApi = {
  /** The caller's own payslips across the team, newest first. */
  mine: () => request<PayslipData[]>('/me/payslips'),
  payslips: (spaceId: string, period?: string) =>
    request<SpacePayslip[]>(`/spaces/${spaceId}/payslips${period ? `?period=${encodeURIComponent(period)}` : ''}`),
  batches: (spaceId: string) => request<PayrollBatch[]>(`/spaces/${spaceId}/payroll-batches`),
  /** Reads a folder file ({ path }) or an upload ({ attachment_id }) into a proposed batch. */
  startImport: (spaceId: string, input: { period: string; path?: string; attachment_id?: string; region?: number; nationality?: 'vn' | 'foreign' }) =>
    request<{ batch: PayrollBatch; skipped: { row: number; reason: string }[] }>(`/spaces/${spaceId}/payroll-batches`, json(input)),
  confirm: (spaceId: string, batchId: string, mapping?: Record<string, number | string | null>) =>
    request<{ batch: PayrollBatch; payslips: number; skipped: { row: number; reason: string }[] }>(`/spaces/${spaceId}/payroll-batches/${batchId}/confirm`, json({ mapping })),
  /** Says the sheet is right for a payslip whose figures differ from the calculator. */
  accept: (spaceId: string, payslipId: string) => request<PayrollBatch>(`/spaces/${spaceId}/payslips/${payslipId}/accept`, { method: 'POST', keepalive: true }),
  discard: (spaceId: string, batchId: string) => request<PayrollBatch>(`/spaces/${spaceId}/payroll-batches/${batchId}/discard`, { method: 'POST' }),
}
