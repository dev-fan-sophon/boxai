import { api } from '@/lib/api'

import { buildQueryParams } from './lib/query-params'
import type {
  GetLogsParams,
  GetLogsResponse,
  GetLogStatsParams,
  GetLogStatsResponse,
  GetTaskLogsParams,
  HeldTaskQuota,
  RequestAttempt,
  TaskBillingView,
  UserInfo,
} from './types'

// ============================================================================
// Generic API Helpers
// ============================================================================

function buildApiPath(endpoint: string, isAdmin: boolean): string {
  return isAdmin ? endpoint : `${endpoint}/self`
}

async function fetchLogs<T>(
  endpoint: string,
  params: T,
  isAdmin: boolean
): Promise<GetLogsResponse> {
  const paramRecord = params as unknown as Record<string, unknown>
  const queryParams = buildQueryParams({
    p: paramRecord.p || 1,
    page_size: paramRecord.page_size || 20,
    ...params,
  })
  const path = buildApiPath(endpoint, isAdmin)
  const res = await api.get(`${path}?${queryParams}`)
  return res.data
}

async function fetchLogStats<T>(
  endpoint: string,
  params: T,
  isAdmin: boolean
): Promise<GetLogStatsResponse> {
  const queryParams = buildQueryParams(
    params as unknown as Record<string, unknown>
  )
  const path = buildApiPath(endpoint, isAdmin)
  const res = await api.get(`${path}/stat?${queryParams}`)
  return res.data
}

// ============================================================================
// Common Log APIs
// ============================================================================

export const getAllLogs = (params: GetLogsParams = {}) =>
  fetchLogs('/api/log', params, true)

export const getUserLogs = (
  params: Omit<GetLogsParams, 'username' | 'channel'> = {}
) => fetchLogs('/api/log', params, false)

export const getLogStats = (params: GetLogStatsParams = {}) =>
  fetchLogStats('/api/log', params, true)

export const getUserLogStats = (
  params: Omit<GetLogStatsParams, 'username' | 'channel'> = {}
) => fetchLogStats('/api/log', params, false)

export async function getUserInfo(
  userId: number
): Promise<{ success: boolean; message?: string; data?: UserInfo }> {
  const res = await api.get(`/api/user/${userId}`)
  return res.data
}

/**
 * Upstream attempts of one request, in attempt order (admin only). Attempts
 * are kept for 14 days, so older requests return an empty list.
 */
export async function getRequestAttempts(
  requestId: string
): Promise<RequestAttempt[]> {
  const res = await api.get<{
    success: boolean
    message?: string
    data?: { items: Array<{ attempts: RequestAttempt[] | null }> | null }
  }>('/api/monitor/attempts', {
    params: { request_id: requestId, p: 1, page_size: 1 },
  })
  if (!res.data.success) throw new Error(res.data.message || 'Request failed')
  const attempts = res.data.data?.items?.[0]?.attempts ?? []
  return [...attempts].sort((a, b) => a.attempt - b.attempt)
}

// ============================================================================
// Task Logs API
// ============================================================================

export const getAllTaskLogs = (params: GetTaskLogsParams) =>
  fetchLogs('/api/task', params, true)

export const getUserTaskLogs = (params: GetTaskLogsParams) =>
  fetchLogs('/api/task', params, false)

export async function getUserTaskBilling(
  taskIds: string[]
): Promise<TaskBillingView[]> {
  const res = await api.get('/api/task/self/billing', {
    params: { task_ids: taskIds.join(',') },
  })
  return res.data?.success ? (res.data.data ?? []) : []
}

export async function getHeldTaskQuota(): Promise<HeldTaskQuota | null> {
  const res = await api.get('/api/task/self/held')
  return res.data?.success ? res.data.data : null
}
