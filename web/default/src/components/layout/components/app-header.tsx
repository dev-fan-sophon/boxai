import { useMemo } from 'react'

import { LanguageSwitcher } from '@/components/language-switcher'
import { LowBalanceAlert } from '@/components/low-balance-alert'
import { NotificationPopover } from '@/components/notification-popover'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { UnreadNoticeDialog } from '@/components/unread-notice-dialog'
import { useNotifications } from '@/hooks/use-notifications'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'

import { defaultTopNavLinks } from '../config/top-nav.config'
import type { TopNavLink } from '../types'
import { Header } from './header'
import { SystemBrand } from './system-brand'
import { TopNav } from './top-nav'

/**
 * General application Header component
 * Integrates navigation bar, search, configuration and profile functions
 *
 * @example
 * // Basic usage
 * <AppHeader />
 *
 * @example
 * // Custom navigation links
 * <AppHeader navLinks={customLinks} />
 *
 * @example
 * // Hide navigation bar and search box
 * <AppHeader showTopNav={false} showSearch={false} />
 *
 * @example
 * // Fully customize left and right content
 * <AppHeader
 *   leftContent={<CustomLeft />}
 *   rightContent={<CustomRight />}
 * />
 */
type AppHeaderProps = {
  /**
   * Custom navigation links, uses default global navigation or dynamically generated from backend if not provided
   */
  navLinks?: TopNavLink[]
  /**
   * Whether to show top navigation bar
   * @default true
   */
  showTopNav?: boolean
  /**
   * Left content, overrides TopNav if provided
   */
  leftContent?: React.ReactNode
  /**
   * Whether to show search box
   * @default true
   */
  showSearch?: boolean
  /**
   * Custom right content, overrides default right content if provided
   */
  rightContent?: React.ReactNode
  /**
   * Whether to show notification button
   * @default true
   */
  showNotifications?: boolean
  /**
   * Whether to show profile dropdown
   * @default true
   */
  showProfileDropdown?: boolean
}

export function AppHeader({
  navLinks = defaultTopNavLinks,
  showTopNav = true,
  leftContent,
  showSearch = true,
  rightContent,
  showNotifications = true,
  showProfileDropdown = true,
}: AppHeaderProps) {
  const dynamicLinks = useTopNavLinks()
  const rawLinks = dynamicLinks.length > 0 ? dynamicLinks : navLinks
  const links = useMemo(
    () =>
      rawLinks.filter(
        (link) =>
          link.href !== '/' &&
          link.href !== '/rankings' &&
          link.href !== '/connect' &&
          link.href !== '/mcp-server'
      ),
    [rawLinks]
  )

  // Notifications hook
  const notifications = useNotifications()

  return (
    <Header>
      <SystemBrand variant='inline' />
      <UnreadNoticeDialog
        unreadNotices={notifications.unreadNotices}
        onAcknowledge={notifications.markAllNoticesRead}
      />
      <LowBalanceAlert />

      {leftContent ? (
        <div className='ms-2 flex items-center'>{leftContent}</div>
      ) : null}

      {rightContent ?? (
        <div className='ms-auto flex items-center gap-1 sm:gap-2'>
          {showTopNav && (
            <div className='me-1'>
              <TopNav links={links} />
            </div>
          )}
          {showSearch && <Search />}
          {showNotifications && (
            <NotificationPopover
              open={notifications.popoverOpen}
              onOpenChange={notifications.setPopoverOpen}
              unreadCount={notifications.unreadCount}
              activeTab={notifications.activeTab}
              onTabChange={notifications.setActiveTab}
              notices={notifications.notices}
              announcements={notifications.announcements}
              loading={notifications.loading}
            />
          )}
          <ThemeSwitch />
          <LanguageSwitcher />
          {showProfileDropdown && <ProfileDropdown />}
        </div>
      )}
    </Header>
  )
}
