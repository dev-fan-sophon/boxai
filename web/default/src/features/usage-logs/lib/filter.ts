import type {
  LogCategory,
  LogFilters,
  CommonLogFilters,
  TaskLogFilters,
} from '../types'

// ============================================================================
// Filter Building Functions
// ============================================================================

/**
 * Build search params from filters based on log category
 */
export function buildSearchParams(
  filters: LogFilters,
  logCategory: LogCategory
): Record<string, unknown> {
  const baseParams: Record<string, unknown> = {
    ...(filters.startTime && { startTime: filters.startTime.getTime() }),
    ...(filters.endTime && { endTime: filters.endTime.getTime() }),
    ...(filters.channel && { channel: filters.channel }),
  }

  switch (logCategory) {
    case 'common': {
      const commonFilters = filters as CommonLogFilters
      return {
        ...baseParams,
        ...(commonFilters.model && { model: commonFilters.model }),
        ...(commonFilters.token && { token: commonFilters.token }),
        ...(commonFilters.group && { group: commonFilters.group }),
        ...(commonFilters.username && { username: commonFilters.username }),
        ...(commonFilters.requestId && { requestId: commonFilters.requestId }),
        ...(commonFilters.upstreamRequestId && {
          upstreamRequestId: commonFilters.upstreamRequestId,
        }),
        ...(commonFilters.quotaSaturation && { quotaSaturation: true }),
        ...(commonFilters.auditAction && {
          auditAction: commonFilters.auditAction,
        }),
        ...(commonFilters.adminUsername && {
          adminUsername: commonFilters.adminUsername,
        }),
        ...(commonFilters.auditSuccess && {
          auditSuccess: commonFilters.auditSuccess,
        }),
        ...(commonFilters.status && { status: commonFilters.status }),
        ...(commonFilters.userId && { userId: commonFilters.userId.trim() }),
        ...(commonFilters.tokenId && {
          tokenId: commonFilters.tokenId.trim(),
        }),
        ...(commonFilters.ip && { ip: commonFilters.ip.trim() }),
      }
    }
    case 'task': {
      const taskFilters = filters as TaskLogFilters
      return {
        ...baseParams,
        ...(taskFilters.taskId && { filter: taskFilters.taskId }),
        ...(taskFilters.username && { username: taskFilters.username }),
        ...(taskFilters.userId && { userId: taskFilters.userId }),
      }
    }
    default:
      return baseParams
  }
}
