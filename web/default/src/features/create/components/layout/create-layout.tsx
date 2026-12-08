import { useRouterState } from '@tanstack/react-router'
import { useLayoutEffect } from 'react'

import { LowBalanceAlert } from '@/components/low-balance-alert'
import { UnreadNoticeDialog } from '@/components/unread-notice-dialog'
import { useTheme } from '@/context/theme-provider'
import { SignInRequiredDialog } from '@/features/playground/components/shell/sign-in-required-dialog'
import { useWorkspaceBootstrap } from '@/features/playground/hooks/use-workspace-bootstrap'
import { useNotifications } from '@/hooks/use-notifications'
import { useCreateStore } from '@/stores/create-store'

import { StudioProvider } from '../../context/studio-context'
import { StudioShellProvider } from '../../context/studio-shell-context'
import { CreateWorkspaceContext } from '../../context/workspace-context'
import { StudioMobileTopBar, StudioRail } from './studio-rail'

import '@/features/playground/styles/playground.css'

/**
 * Shell of the creation studio: slim left icon rail on desktop, compact
 * top bar on mobile, and a full-bleed dark-first creative stage beside it.
 * Owns the generation queue, studio theme override, and workspace bootstrap
 * so moving between tools keeps running jobs, the catalog, and account scope.
 */
export function CreateLayout(props: { children: React.ReactNode }) {
  const workspace = useWorkspaceBootstrap({ surface: 'create' })
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const studioTheme = useCreateStore((state) => state.studioTheme)
  const { setThemeOverride } = useTheme()
  const notifications = useNotifications()

  // Before paint, so a light-theme user never sees a light Studio frame.
  useLayoutEffect(() => {
    setThemeOverride(studioTheme)
  }, [setThemeOverride, studioTheme])

  useLayoutEffect(() => () => setThemeOverride(null), [setThemeOverride])

  return (
    <CreateWorkspaceContext.Provider value={workspace}>
      <StudioProvider>
        <StudioShellProvider>
          <UnreadNoticeDialog
            unreadNotices={notifications.unreadNotices}
            onAcknowledge={notifications.markAllNoticesRead}
          />
          <LowBalanceAlert />
          <div className='playground-workbench bg-background text-foreground flex size-full min-h-0 flex-col overflow-hidden md:flex-row'>
            <StudioMobileTopBar />
            <StudioRail pathname={pathname} />
            <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
              {props.children}
            </div>
          </div>
          <SignInRequiredDialog
            open={workspace.signInDialogOpen}
            onOpenChange={workspace.setSignInDialogOpen}
            redirect={pathname}
          />
        </StudioShellProvider>
      </StudioProvider>
    </CreateWorkspaceContext.Provider>
  )
}
