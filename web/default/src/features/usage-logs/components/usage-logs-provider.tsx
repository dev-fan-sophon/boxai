import { useNavigate } from '@tanstack/react-router'
/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react'

import type { UsageLogsSectionId } from '../section-manifest'
import type { ChannelAffinityInfo } from '../types'

/**
 * Usage-logs page mode.
 *
 * - `self`: personal logs only (`/api/log/self`, console entry)
 * - `site`: platform-wide admin logs (`/api/log`, admin entry)
 *
 * Mode is fixed by route so console and admin no longer share one blended page.
 */
export type UsageLogsMode = 'self' | 'site'

/** Search params shared by personal and site usage-logs routes. */
export type UsageLogsSearch = {
  page?: number
  pageSize?: number
  type?: string[]
  filter?: string
  model?: string
  token?: string
  channel?: string
  group?: string
  username?: string
  userId?: string
  requestId?: string
  upstreamRequestId?: string
  quotaSaturation?: boolean
  auditAction?: string
  adminUsername?: string
  auditSuccess?: string
  startTime?: number
  endTime?: number
  taskView?: 'task' | 'drawing'
}

interface UsageLogsContextValue {
  mode: UsageLogsMode
  /** Path prefix without trailing section, e.g. `/usage-logs` or `/admin/usage-logs`. */
  basePath: string
  section: UsageLogsSectionId
  searchParams: UsageLogsSearch
  /** Navigate within the current mode's usage-logs section, merging search. */
  navigateLogs: (options: {
    section?: UsageLogsSectionId
    search?: UsageLogsSearch
  }) => void
  selectedUserId: number | null
  setSelectedUserId: (userId: number | null) => void
  userInfoDialogOpen: boolean
  setUserInfoDialogOpen: (open: boolean) => void
  affinityTarget: ChannelAffinityInfo | null
  setAffinityTarget: (target: ChannelAffinityInfo | null) => void
  affinityDialogOpen: boolean
  setAffinityDialogOpen: (open: boolean) => void
  sensitiveVisible: boolean
  setSensitiveVisible: (visible: boolean) => void
}

const UsageLogsContext = createContext<UsageLogsContextValue | undefined>(
  undefined
)

export function UsageLogsProvider(props: {
  mode: UsageLogsMode
  basePath: string
  section: UsageLogsSectionId
  searchParams: UsageLogsSearch
  children: ReactNode
}) {
  const navigate = useNavigate()
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null)
  const [userInfoDialogOpen, setUserInfoDialogOpen] = useState(false)
  const [affinityTarget, setAffinityTarget] =
    useState<ChannelAffinityInfo | null>(null)
  const [affinityDialogOpen, setAffinityDialogOpen] = useState(false)
  const [sensitiveVisible, setSensitiveVisible] = useState(true)

  const navigateLogs = useCallback(
    (options: { section?: UsageLogsSectionId; search?: UsageLogsSearch }) => {
      const nextSection = options.section ?? props.section
      const nextSearch = options.search ?? props.searchParams
      if (props.mode === 'site') {
        void navigate({
          to: '/admin/usage-logs/$section',
          params: { section: nextSection },
          search: nextSearch,
        })
        return
      }
      const nextTab = nextSection === 'common' ? 'logs' : 'tasks'
      void navigate({
        to: '/usage/$tab',
        params: { tab: nextTab },
        search: {
          ...nextSearch,
          taskView: nextSection === 'common' ? undefined : nextSection,
        },
      })
    },
    [navigate, props.mode, props.searchParams, props.section]
  )

  return (
    <UsageLogsContext.Provider
      value={{
        mode: props.mode,
        basePath: props.basePath,
        section: props.section,
        searchParams: props.searchParams,
        navigateLogs,
        selectedUserId,
        setSelectedUserId,
        userInfoDialogOpen,
        setUserInfoDialogOpen,
        affinityTarget,
        setAffinityTarget,
        affinityDialogOpen,
        setAffinityDialogOpen,
        sensitiveVisible,
        setSensitiveVisible,
      }}
    >
      {props.children}
    </UsageLogsContext.Provider>
  )
}

export function useUsageLogsContext() {
  const context = useContext(UsageLogsContext)
  if (!context) {
    throw new Error('useUsageLogsContext must be used within UsageLogsProvider')
  }
  return context
}

/**
 * Resolves whether the current usage-logs page is the site-wide admin view.
 * Data fetching and admin-only UI must key off `isAdminView`, which is fixed
 * by route mode — not by an in-page All/Mine toggle.
 */
export function useLogsViewScope() {
  const { mode } = useUsageLogsContext()

  return {
    mode,
    /** Site-wide page is only mounted for admins; still true when mode is site. */
    isAdminView: mode === 'site',
  }
}
