import { useLocation } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { resolveSidebarView } from '@/components/layout/lib/sidebar-view-registry'
import { isAdminWorkspacePath } from '@/components/layout/lib/url-utils'
import type { NavGroup, ResolvedSidebarView } from '@/components/layout/types'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { useSidebarConfig } from './use-sidebar-config'
import { useSidebarData } from './use-sidebar-data'

/** Sentinel keys used for workspace navigation in animation `key=` props */
const CONSOLE_VIEW_KEY = '__console'
const ADMIN_VIEW_KEY = '__admin'

/**
 * Resolve the active sidebar view for the current location.
 *
 * - Returns the matching nested {@link SidebarView} (with its nav groups) when
 *   the URL belongs to a registered drill-in workspace (e.g. System Settings).
 * - For Admin+ users on admin paths, shows only the Admin sidebar workspace.
 * - Otherwise shows only the streamlined Console workspace.
 */
export function useSidebarView(): ResolvedSidebarView {
  const { t } = useTranslation()
  const pathname = useLocation({ select: (l) => l.pathname })
  const userRole = useAuthStore((s) => s.auth.user?.role)
  const rootSidebarData = useSidebarData()
  const configFilteredRoot = useSidebarConfig(rootSidebarData.navGroups)

  const isAdmin = (userRole ?? ROLE.GUEST) >= ROLE.ADMIN
  const inAdminWorkspace = isAdmin && isAdminWorkspacePath(pathname)

  const workspaceNavGroups = useMemo<NavGroup[]>(() => {
    const role = userRole ?? ROLE.GUEST
    return configFilteredRoot
      .filter((group) =>
        inAdminWorkspace ? group.id === 'admin' : group.id !== 'admin'
      )
      .map((group) => {
        const items = group.items.filter(
          (item) => item.requiredRole === undefined || role >= item.requiredRole
        )
        return items.length === group.items.length ? group : { ...group, items }
      })
      .filter((group) => group.items.length > 0)
  }, [configFilteredRoot, inAdminWorkspace, userRole])

  const view = resolveSidebarView(pathname)

  if (view) {
    return {
      key: view.id,
      view,
      navGroups: view.getNavGroups(t),
    }
  }

  return {
    key: inAdminWorkspace ? ADMIN_VIEW_KEY : CONSOLE_VIEW_KEY,
    view: null,
    navGroups: workspaceNavGroups,
  }
}
