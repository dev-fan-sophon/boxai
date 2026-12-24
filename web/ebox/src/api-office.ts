import { request } from './api'

/** Clients for leave, imported lists, recurring work, courses, and saved picture templates. */

export type LeaveKind = 'annual' | 'sick' | 'personal' | 'maternity' | 'other'
export type LeaveRequest = { number: number; thread_id: string; kind: LeaveKind; from: string; to: string; days: number; stage: string }
export type LeaveDays = {
  user_id: number
  name: string
  year: number
  taken: Record<LeaveKind, number>
  waiting: number
  entitlement: number | null
  /** Annual days left; null without an imported balance. */
  left: number | null
  requests: LeaveRequest[]
}
/** `people` are those the reader may know about: none for an employee, their reports for an approver. */
export type LeaveOverview = { year: number; me: LeaveDays | null; people: LeaveDays[] }

export type Learner = { thread_id: string; user_id: number; name: string; opened_at: number | null; finished_at: number | null }
export type Course = {
  thread_id: string
  space_id: string
  title: string
  file_id: string
  file_name: string
  finish_by: string | null
  given_at: number
  opened_at: number | null
  finished_at: number | null
}

export type ImageTemplate = { id: string; name: string; prompt: string; scope: 'me' | 'team'; by_name: string; created_at: number; preview: boolean; can_delete: boolean }

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

export const officeApi = {
  leave: (spaceId: string) => request<LeaveOverview>(`/spaces/${spaceId}/leave`),
  /** Reads a sheet already in the desk's folder; a manager confirms what it found. */
  importRecords: (spaceId: string, fileId: string) => request<unknown>(`/spaces/${spaceId}/imports`, post({ file_id: fileId })),
  decideImport: (spaceId: string, importId: string, accept: boolean) => request<{ added: number; updated: number }>(`/spaces/${spaceId}/imports/${importId}`, post({ accept })),
  /** Starts a proposed rhythm, or stops one. */
  decideRepeat: (spaceId: string, repeatId: string, keep: boolean) => request<void>(`/spaces/${spaceId}/repeats/${repeatId}`, post({ keep })),
  courses: (spaceId: string) => request<{ thread_id: string; learners: Learner[] }[]>(`/spaces/${spaceId}/courses`),
  myCourses: () => request<Course[]>('/me/courses'),
  markCourse: (threadId: string, finished: boolean) => request<unknown>(`/me/courses/${threadId}`, post({ finished })),
}

export const imageTemplateApi = {
  list: () => request<ImageTemplate[]>('/image-templates'),
  save: (input: { name: string; prompt: string; scope: 'me' | 'team'; thread_id: string; asset_id: number }) => request<{ id: string }>('/image-templates', post(input)),
  remove: (id: string) => request<void>(`/image-templates/${id}`, { method: 'DELETE' }),
  previewUrl: (id: string) => `/ebox-api/image-templates/${id}/preview`,
}
