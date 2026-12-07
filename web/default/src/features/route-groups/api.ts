import { t } from 'i18next'

import { api, type ApiRequestConfig } from '@/lib/api'

import type {
  ModelRoute,
  RouteCandidate,
  RouteGroup,
  RouteGroupDraft,
  RouteGroupPreview,
  RouteGroupRevision,
} from './types'

type ApiEnvelope<T> = {
  success: boolean
  message?: string
  data: T
}

const quiet: ApiRequestConfig = {
  skipBusinessError: true,
  skipErrorHandler: true,
}

/** Thrown when the backend rejects a route group; lists every problem. */
export class RouteGroupError extends Error {
  problems: string[]
  constructor(message: string, problems: string[]) {
    super(message)
    this.problems = problems
  }
}

function unwrap<T>(response: ApiEnvelope<T>): T {
  if (!response.success) {
    const data = response.data as { problems?: string[] } | null
    throw new RouteGroupError(
      response.message || t('Operation failed'),
      data?.problems ?? []
    )
  }
  return response.data
}

export const routeGroupQueryKeys = {
  all: ['route-groups'] as const,
  models: () => [...routeGroupQueryKeys.all, 'models'] as const,
  revisions: (id: number) =>
    [...routeGroupQueryKeys.all, 'revisions', id] as const,
  candidates: (models: string[]) =>
    [...routeGroupQueryKeys.all, 'candidates', models] as const,
  preview: (draft: RouteGroupDraft) =>
    [...routeGroupQueryKeys.all, 'preview', draft] as const,
}

export async function listModelRoutes(): Promise<ModelRoute[]> {
  const res = await api.get<ApiEnvelope<ModelRoute[]>>(
    '/api/route_groups/models',
    quiet
  )
  return unwrap(res.data) ?? []
}

/** Creates routes from channel priorities; no models means every model. */
export async function initModelRoutes(
  models: string[]
): Promise<{ created: string[]; failed: Record<string, string> }> {
  const res = await api.post<
    ApiEnvelope<{ created: string[]; failed: Record<string, string> }>
  >('/api/route_groups/models/init', { models }, quiet)
  return unwrap(res.data)
}

export async function saveRouteGroup(
  draft: RouteGroupDraft
): Promise<RouteGroup> {
  const res = draft.id
    ? await api.put<ApiEnvelope<RouteGroup>>(
        `/api/route_groups/${draft.id}`,
        draft,
        quiet
      )
    : await api.post<ApiEnvelope<RouteGroup>>('/api/route_groups', draft, quiet)
  return unwrap(res.data)
}

export async function deleteRouteGroup(id: number): Promise<void> {
  const res = await api.delete<ApiEnvelope<null>>(
    `/api/route_groups/${id}`,
    quiet
  )
  unwrap(res.data)
}

export async function listRouteGroupRevisions(
  id: number
): Promise<RouteGroupRevision[]> {
  const res = await api.get<ApiEnvelope<RouteGroupRevision[]>>(
    `/api/route_groups/${id}/revisions`,
    quiet
  )
  return unwrap(res.data) ?? []
}

export async function rollbackRouteGroup(
  id: number,
  revision: number
): Promise<RouteGroup> {
  const res = await api.post<ApiEnvelope<RouteGroup>>(
    `/api/route_groups/${id}/rollback`,
    { revision },
    quiet
  )
  return unwrap(res.data)
}

export async function previewRouteGroup(
  draft: RouteGroupDraft
): Promise<RouteGroupPreview> {
  const res = await api.post<ApiEnvelope<RouteGroupPreview>>(
    '/api/route_groups/preview',
    draft,
    quiet
  )
  return unwrap(res.data)
}

export async function listRouteCandidates(
  models: string[]
): Promise<RouteCandidate[]> {
  const res = await api.get<ApiEnvelope<RouteCandidate[]>>(
    '/api/route_groups/candidates',
    { ...quiet, params: { models: models.join(',') } }
  )
  return unwrap(res.data) ?? []
}

/** Adds one channel to the routes of many models at the given position. */
export async function addChannelToModelRoutes(request: {
  channel_id: number
  models: string[]
  position: 'backup' | 'parallel' | 'primary'
}): Promise<{ changed: string[]; failed: Record<string, string> }> {
  const res = await api.post<
    ApiEnvelope<{ changed: string[]; failed: Record<string, string> }>
  >('/api/route_groups/models/add_channel', request, quiet)
  return unwrap(res.data)
}
