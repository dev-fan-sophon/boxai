import { ApiError } from './api'
import type { BoxDefinition, BoxField, FieldValue, SpaceRecord } from './api'

/** Clients for universal upload (intake), suggested member access, and the employee's own page. */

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

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export type IntakeStatus = 'reading' | 'routing' | 'pending' | 'filed' | 'failed' | 'dismissed'
export type IntakeAbout = 'file' | 'record' | 'task'
export type IntakeSuggestion = { space_id: string; space_name: string; folder: string; confidence: number; about: IntakeAbout; reason: string }
export type IntakeItem = {
  id: string
  name: string
  mime: string
  size: number
  status: IntakeStatus
  summary: string
  suggestions: IntakeSuggestion[]
  space_id: string | null
  space_name: string | null
  folder: string | null
  file_id: string | null
  path: string | null
  /** It went to the company rules, where an admin confirms who follows it. */
  rule: boolean
  auto: boolean
  error: string | null
  created_at: number
  updated_at: number
}

export type SpaceRoleChoice = 'manager' | 'member' | 'viewer' | 'none'
export type SpaceAccess = { space_id: string; role: SpaceRoleChoice }
export type Grant = { team_roles: string[]; new_roles: { id: string; label: string }[]; spaces: SpaceAccess[]; monthly_limit_usd: number }
export type AccessSuggestion = Grant & { name: string; email: string; reason: string; open_spaces: string[] }
export type WaitingGrant = {
  id: string
  label: string
  invite_id: number | null
  email: string | null
  grant: Grant
  state: 'waiting' | 'applied' | 'cancelled'
  user_id: number | null
  limit_pending: boolean
  created_by_name: string
  created_at: number
  applied_at: number | null
}

export type ChangeRequest = { id: number; record_id: string; field: string; value: FieldValue; state: 'confirmed' | 'proposed' | 'replaced' | 'rejected'; created_at: number; decided_by: string | null }
export type MyRecord = {
  space_id: string
  space_name: string
  label: string
  fields: BoxField[]
  private: string[]
  translations?: BoxDefinition['translations']
  record: SpaceRecord & { user_id: number | null }
}
export type Learning = {
  space_id: string
  space_name: string
  file_id: string
  path: string
  name: string
  headline: string | null
  kind: string | null
  created_at: number
  for_you: boolean
}
export type Celebration = { kind: 'birthday' | 'anniversary'; date: string; days: number; years: number | null; name: string; user_id: number | null; mine: boolean; space_id: string }
export type Portal = { records: MyRecord[]; requests: ChangeRequest[]; learning: Learning[]; celebrations: Celebration[] }
export type BindingHint = { record_id: string; number: number; title: string; user_id: number; by: 'email' | 'phone' | 'name' }

/** The payroll agent's contract for GET /me/payslips. */
export type PayslipLine = { group: 'earning' | 'employee_deduction' | 'tax' | 'employer_cost'; label: string; amount: number }
export type Payslip = {
  id: string
  period: string
  space_id: string
  employee_name: string
  employee_code: string
  currency: 'VND'
  gross: number
  net: number
  lines: PayslipLine[]
  checks: { label: string; expected: number; actual: number; ok: boolean }[]
  source_name: string
}

export const portalApi = {
  intake: () => request<IntakeItem[]>('/intake'),
  /** Spaces the person writes in, with their folders, for filing by hand. */
  places: () => request<{ id: string; name: string; folders: string[] }[]>('/intake/places'),
  /** Routes a file already uploaded with api.upload. */
  route: (attachmentId: string) => request<IntakeItem>('/intake', json('POST', { attachment_id: attachmentId })),
  confirm: (id: string, spaceId: string, folder: string) => request<IntakeItem>(`/intake/${id}/confirm`, json('POST', { space_id: spaceId, folder })),
  dismiss: (id: string) => request<void>(`/intake/${id}/dismiss`, { method: 'POST' }),

  suggestAccess: (text: string, userId?: number) =>
    request<{ suggestion: AccessSuggestion; current: { team_roles: string[]; spaces: SpaceAccess[] } | null }>('/team/suggest-access', json('POST', { text, user_id: userId })),
  grants: () => request<{ grants: WaitingGrant[]; applied: string[] }>('/team/grants'),
  /** Applies at once to a member, or keeps it for an invite link or email. */
  grant: (grant: Grant, target: { user_id?: number; invite_id?: number; email?: string; label?: string }) =>
    request<{ applied: boolean; grant?: WaitingGrant }>('/team/grants', json('POST', { grant, ...target })),
  cancelGrant: (id: string) => request<void>(`/team/grants/${id}`, { method: 'DELETE' }),
  limitDone: (id: string) => request<void>(`/team/grants/${id}/limit`, { method: 'POST' }),

  portal: () => request<Portal>('/me/portal'),
  requestChange: (spaceId: string, recordId: string, field: string, value: unknown) =>
    request<ChangeRequest>('/me/profile-requests', json('POST', { space_id: spaceId, record_id: recordId, field, value })),
  payslips: () => request<Payslip[]>('/me/payslips'),
  bind: (spaceId: string, recordId: string, userId: number | null) => request<SpaceRecord>(`/spaces/${spaceId}/records/${recordId}/bind`, json('PUT', { user_id: userId })),
  bindingHints: (spaceId: string) => request<BindingHint[]>(`/spaces/${spaceId}/record-bindings`),
}
