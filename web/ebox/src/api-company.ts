import { request } from './api'

/** Client for the company profile: what Ebox read, what an admin confirmed, and what it still asks. */

export type CompanyField =
  | 'logo'
  | 'name_zh'
  | 'name_vi'
  | 'name_en'
  | 'industry'
  | 'business'
  | 'sites'
  | 'upstream'
  | 'downstream'
  | 'products'
  | 'colors'
  | 'ranking'
  | 'revenue'
  | 'website'
export type Site = { kind: 'hq' | 'branch'; name: string; address: string; headcount: number | null }
export type CompanyValue = string | string[] | Site[] | { attachment: string }
/** `missing`: Ebox looked and found no public source. `skipped`: an admin passed over it or took it out. */
export type CompanyFact = {
  field: CompanyField
  state: 'confirmed' | 'proposed' | 'skipped' | 'missing'
  value: CompanyValue | null
  source: string
  source_url: string | null
  admins_only: boolean
  by_name: string
  updated_at: number
}
export type CompanyRead = { id: string; kind: 'website' | 'file'; name: string; status: 'reading' | 'done' | 'failed'; found: number; error: string | null; created_at: number }
export type CompanyQuestion = { field: CompanyField; site?: string }
export type Company = { can_edit: boolean; facts: CompanyFact[]; reads: CompanyRead[]; questions: CompanyQuestion[] }

const send = (path: string, method: string, body?: unknown) => request<Company>(`/company${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export const companyApi = {
  get: () => request<Company>('/company'),
  /** Ebox reads it in the background; its findings wait for an admin. */
  read: (from: { url: string } | { attachment_id: string }) => send('/read', 'POST', from),
  /** Without fields, everything that waits. */
  decide: (fields: CompanyField[], accept: boolean) => send('/decide', 'POST', { fields, accept }),
  answer: (question: CompanyQuestion, text: string) => send('/answer', 'POST', { ...question, text }),
  skip: (field: CompanyField) => send('/answer', 'POST', { field, skip: true }),
  set: (field: CompanyField, change: { value?: CompanyValue; admins_only?: boolean }) => send(`/facts/${field}`, 'PUT', change),
  remove: (field: CompanyField) => send(`/facts/${field}`, 'DELETE'),
  logoUrl: (stamp: number, waiting = false) => `/ebox-api/company/logo?${waiting ? 'waiting=1&' : ''}v=${stamp}`,
}
