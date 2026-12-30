import { ApiError } from './api'
import type { ThreadInfo } from './api'

/**
 * Agents and their projects, under /ebox-api like the rest of Ebox. An agent
 * is a desk (Space) with a profile; a project is a piece of work under one
 * agent that reuses its tracker's flow.
 */

export type AgentSpace = { id: string; name: string; open_tasks: number; mine: number; open_projects: number }
export type Agent = {
  id: string
  icon: string
  name: string
  summary: string
  capabilities: string[]
  /** The team has this desk; `space` is null when the caller cannot open it. */
  present: boolean
  space: AgentSpace | null
}
/** Three boards, each a few kinds of work, each with the ids of the desks that do it; a desk can be on two boards. */
export type Board = { id: string; name: string; groups: { id: string; name: string; agents: string[] }[] }
export type AgentDirectory = { can_manage: boolean; boards: Board[]; agents: Agent[] }

export type ProjectPerson = { user_id: number; role: string }
export type ProjectProgress = {
  stages: { id: string; label: string; final: boolean; count: number }[]
  drafts: number
  total: number
  open: number
  done: number
  done_stage: string | null
  target: number | null
  ratio: number | null
}
export type Project = {
  id: string
  space_id: string
  title: string
  brief: string
  target: number | null
  state: 'open' | 'closed'
  people: ProjectPerson[]
  created_by: number
  created_at: number
  updated_at: number
  progress: ProjectProgress
  can_edit: boolean
}
export type ProjectTask = {
  thread_id: string
  number: number
  title: string
  stage: string
  stage_label: string
  final: boolean
  assignee_id: number | null
  assignee_name: string | null
  due_date: string | null
  overdue: boolean
  /** Labels of the steps the caller may take on it now. */
  actions: string[]
  updated_at: number
}
export type ProjectDetail = Project & { roles: { id: string; label: string }[]; my_roles: string[]; tasks: ProjectTask[] }
export type ProjectInput = { title?: string; brief?: string; target?: number | null; people?: ProjectPerson[]; state?: 'open' | 'closed' }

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

export const agentApi = {
  list: (lang: string) => request<AgentDirectory>(`/agents?lang=${encodeURIComponent(lang)}`),
  add: (id: string) => request<{ id: string; name: string }>(`/agents/${id}`, { method: 'POST' }),
}

export const projectApi = {
  list: (spaceId: string, closed = false) => request<Project[]>(`/spaces/${spaceId}/projects${closed ? '?closed=1' : ''}`),
  get: (spaceId: string, projectId: string) => request<ProjectDetail>(`/spaces/${spaceId}/projects/${projectId}`),
  /** One project for each title, with the same people, target, and brief. */
  create: (spaceId: string, input: Omit<ProjectInput, 'title'> & { titles: string[] }) => request<Project[]>(`/spaces/${spaceId}/projects`, { method: 'POST', body: JSON.stringify(input) }),
  update: (spaceId: string, projectId: string, input: ProjectInput) =>
    request<Project>(`/spaces/${spaceId}/projects/${projectId}`, { method: 'PATCH', body: JSON.stringify(input) }),
  /** Adds a task per title; Ebox starts on one when someone writes in it. */
  addTasks: (spaceId: string, projectId: string, titles: string[], model: string) =>
    request<{ added: { thread_id: string; number: number; title: string; draft: boolean }[]; known: string[] }>(`/spaces/${spaceId}/projects/${projectId}/tasks`, { method: 'POST', body: JSON.stringify({ titles, model }) }),
  /** Starts a task in the project; Ebox reads the project before it first answers. */
  startTask: (spaceId: string, projectId: string, content: string, model: string) =>
    request<ThreadInfo & { project_id: string }>(`/spaces/${spaceId}/projects/${projectId}/threads`, { method: 'POST', body: JSON.stringify({ content, model }) }),
}
