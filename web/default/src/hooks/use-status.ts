import { queryOptions, useQuery } from '@tanstack/react-query'

import type { SystemStatus } from '@/features/auth/types'
import { getStatus } from '@/lib/api'
import {
  mapStatusDataToConfig,
  useSystemConfigStore,
} from '@/stores/system-config-store'

const STATUS_STORAGE_KEY = 'status'

/**
 * The last `/api/status` payload, persisted so branding and module gates are
 * right on the first paint. It is the stored copy of the `['status']` query,
 * written only by that query.
 */
export function readCachedStatus(): SystemStatus | undefined {
  try {
    const saved = window.localStorage.getItem(STATUS_STORAGE_KEY)
    return saved ? (JSON.parse(saved) as SystemStatus) : undefined
  } catch {
    return undefined
  }
}

/**
 * The only loader of `/api/status`. Every consumer reads it through this
 * query; the system config store is a derived view it refreshes.
 */
export const statusQueryOptions = queryOptions({
  queryKey: ['status'],
  queryFn: async () => {
    const status = (await getStatus()) as SystemStatus | null
    if (!status) return null
    useSystemConfigStore.getState().setConfig(mapStatusDataToConfig(status))
    try {
      window.localStorage.setItem(STATUS_STORAGE_KEY, JSON.stringify(status))
    } catch {
      // Storage can be unavailable in private mode; the query still holds it.
    }
    return status
  },
  // The stored copy renders immediately and is refetched on first use.
  initialData: readCachedStatus,
  initialDataUpdatedAt: 0,
  staleTime: 5 * 60 * 1000,
  gcTime: 30 * 60 * 1000,
})

export function useStatus() {
  const { data, isPending, error } = useQuery(statusQueryOptions)

  return {
    status: data ?? null,
    loading: isPending,
    error,
  }
}
