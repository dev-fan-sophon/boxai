import { useLocation, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { LayoutDashboard, Shield } from '@/components/icons'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { isAdminWorkspacePath } from '../lib/url-utils'

type WorkspaceMode = 'console' | 'admin'

/**
 * Dual-workspace switcher shown in the sidebar header for admin+ accounts
 * when browsing root Console or Admin sections (hidden inside nested views).
 */
export function SidebarWorkspaceSwitcher() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const pathname = useLocation({ select: (l) => l.pathname })
  const { state, setOpenMobile } = useSidebar()
  const userRole = useAuthStore((s) => s.auth.user?.role ?? ROLE.GUEST)

  if (userRole < ROLE.ADMIN) {
    return null
  }

  const workspace: WorkspaceMode = isAdminWorkspacePath(pathname)
    ? 'admin'
    : 'console'
  const collapsed = state === 'collapsed'

  const handleSelectWorkspace = (next: WorkspaceMode) => {
    if (next === workspace) return
    setOpenMobile(false)
    if (next === 'admin') {
      void navigate({
        to: '/admin/monitor/$section',
        params: { section: 'overview' },
      })
      return
    }
    void navigate({
      to: '/dashboard/$section',
      params: { section: 'overview' },
    })
  }

  if (collapsed) {
    const nextWorkspace: WorkspaceMode =
      workspace === 'admin' ? 'console' : 'admin'
    const label =
      workspace === 'admin' ? t('Switch to Console') : t('Switch to Admin')

    return (
      <SidebarHeader className='border-sidebar-border/50 border-b px-2 py-2'>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              className='size-8 justify-center'
              aria-label={label}
              tooltip={label}
              onClick={() => handleSelectWorkspace(nextWorkspace)}
            >
              {workspace === 'admin' ? (
                <Shield className='size-4' />
              ) : (
                <LayoutDashboard className='size-4' />
              )}
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
    )
  }

  return (
    <SidebarHeader className='border-sidebar-border/50 border-b px-2 py-2'>
      <SegmentedControl<WorkspaceMode>
        size='sm'
        fullWidth
        aria-label={t('Workspace switcher')}
        value={workspace}
        onValueChange={handleSelectWorkspace}
        options={[
          {
            value: 'console',
            label: t('Console'),
            icon: <LayoutDashboard className='size-3.5' />,
          },
          {
            value: 'admin',
            label: t('Admin'),
            icon: <Shield className='size-3.5' />,
          },
        ]}
      />
    </SidebarHeader>
  )
}
