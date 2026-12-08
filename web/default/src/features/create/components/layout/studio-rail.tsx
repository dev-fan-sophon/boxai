import { Link, useRouterState } from '@tanstack/react-router'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'

import {
  FolderClock,
  HelpCircle,
  LayoutDashboard,
  LogIn,
  Moon,
  Sparkles,
  Sun,
} from '@/components/icons'
import { HeaderLogo } from '@/components/layout/components/header-logo'
import { NotificationPopover } from '@/components/notification-popover'
import { ProfileDropdown } from '@/components/profile-dropdown'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useNotifications } from '@/hooks/use-notifications'
import { useSystemConfig } from '@/hooks/use-system-config'
import { MOTION_SPRING } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { useCreateStore } from '@/stores/create-store'

import { CREATE_NAV } from '../../constants'
import { useStudioShell } from '../../context/studio-shell-context'
import { useCreateWorkspace } from '../../context/workspace-context'
import { BalanceForecast } from './balance-forecast'
import { QueuePopover } from './queue-popover'

const SHORTCUT_ITEMS = [
  { keys: '⌘/Ctrl + K', labelKey: 'Switch model' },
  { keys: '⌘/Ctrl + Enter', labelKey: 'Generate' },
  { keys: 'I', labelKey: 'Toggle inspector' },
  { keys: 'P', labelKey: 'Toggle projects' },
  { keys: '1 / 2 / 3', labelKey: 'Grid density' },
  { keys: 'Esc', labelKey: 'Close or exit selection' },
] as const

function isCreateToolRoute(pathname: string): boolean {
  return (
    pathname.startsWith('/studio/image') ||
    pathname.startsWith('/studio/video') ||
    pathname.startsWith('/studio/audio') ||
    pathname === '/studio' ||
    pathname === '/studio/'
  )
}

function RailTooltip(props: {
  label: string
  shortcut?: string
  children: React.ReactElement
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipContent side='right' className='flex items-center gap-2'>
        <span>{props.label}</span>
        {props.shortcut && (
          <kbd className='bg-background/20 text-3xs rounded px-1 py-px font-mono opacity-85'>
            {props.shortcut}
          </kbd>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

function BrandMarkButton(props: { className?: string }) {
  const { t } = useTranslation()
  const {
    systemName,
    logo: systemLogo,
    loading,
    logoLoaded,
  } = useSystemConfig()

  return (
    <Link
      to='/'
      aria-label={systemName || t('Back to home')}
      title={t('Back to home')}
      className={cn(
        'focus-visible:ring-ring hover:bg-accent transition-ui duration-control flex items-center justify-center rounded-xl outline-none focus-visible:ring-2',
        props.className ?? 'size-10'
      )}
    >
      {systemLogo && logoLoaded && !loading ? (
        <HeaderLogo
          src={systemLogo}
          alt={systemName}
          loading={loading}
          logoLoaded={logoLoaded}
          className='size-6 rounded-lg object-contain'
        />
      ) : (
        <span className='bg-primary/15 text-primary ring-primary/25 flex size-7 items-center justify-center rounded-lg ring-1'>
          <Sparkles className='size-4' weight='fill' aria-hidden='true' />
        </span>
      )}
    </Link>
  )
}

function ThemeToggleButton(props: { compactMobile?: boolean }) {
  const { t } = useTranslation()
  const studioTheme = useCreateStore((state) => state.studioTheme)
  const toggleStudioTheme = useCreateStore((state) => state.toggleStudioTheme)
  const isDark = studioTheme === 'dark'
  const label = isDark
    ? t('Switch to light gallery')
    : t('Switch to dark gallery')

  const button = (
    <button
      type='button'
      onClick={toggleStudioTheme}
      aria-label={label}
      title={label}
      className={cn(
        'text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-ui duration-control flex items-center justify-center rounded-xl outline-none focus-visible:ring-2',
        props.compactMobile ? 'size-8' : 'size-10'
      )}
    >
      {isDark ? (
        <Sun className='size-4' aria-hidden='true' />
      ) : (
        <Moon className='size-4' aria-hidden='true' />
      )}
    </button>
  )

  if (props.compactMobile) return button
  return <RailTooltip label={label}>{button}</RailTooltip>
}

function ShortcutsPopoverButton() {
  const { t } = useTranslation()
  const shell = useStudioShell()

  return (
    <Popover open={shell?.shortcutsOpen} onOpenChange={shell?.setShortcutsOpen}>
      <PopoverTrigger
        render={
          <button
            type='button'
            aria-label={t('Keyboard shortcuts')}
            title={t('Keyboard shortcuts')}
            className='text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-ui duration-control flex size-10 items-center justify-center rounded-xl outline-none focus-visible:ring-2'
          />
        }
      >
        <HelpCircle className='size-4' aria-hidden='true' />
      </PopoverTrigger>
      <PopoverContent
        side='right'
        align='end'
        sideOffset={8}
        className='w-64 gap-2 p-3'
      >
        <PopoverHeader>
          <PopoverTitle className='text-xs font-semibold'>
            {t('Keyboard shortcuts')}
          </PopoverTitle>
        </PopoverHeader>
        <dl className='space-y-1.5 text-xs'>
          {SHORTCUT_ITEMS.map((item) => (
            <div
              key={item.keys}
              className='flex items-center justify-between gap-2'
            >
              <dt className='text-muted-foreground'>{t(item.labelKey)}</dt>
              <dd>
                <kbd className='border-border/70 bg-muted/60 text-foreground text-3xs rounded-md border px-1.5 py-0.5 font-mono'>
                  {item.keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Slim desktop left icon rail for the Creative OS shell (`w-14`).
 * Houses primary creation surfaces, drawer triggers (Projects / Queue),
 * balance forecast, gallery theme toggle, notifications, and profile.
 */
export function StudioRail(props: { pathname: string }) {
  const { t } = useTranslation()
  const shell = useStudioShell()
  const workspace = useCreateWorkspace()
  const user = useAuthStore((state) => state.auth.user)
  const notifications = useNotifications()
  const showProjects = isCreateToolRoute(props.pathname) && shell !== null

  return (
    <aside
      aria-label={t('Studio navigation')}
      className='border-border/55 bg-sidebar/80 supports-backdrop-filter:bg-sidebar/65 hidden w-14 shrink-0 flex-col items-center border-r py-2.5 backdrop-blur-xl md:flex'
    >
      <BrandMarkButton />

      <nav
        aria-label={t('Creation tools')}
        className='mt-3 flex flex-col items-center gap-1'
      >
        {CREATE_NAV.map((item) => {
          const href = `/studio/${item.id}`
          const active = props.pathname.startsWith(href)
          const Icon = item.Icon
          return (
            <RailTooltip key={item.id} label={t(item.labelKey)}>
              <Link
                to={href}
                aria-label={t(item.labelKey)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'focus-visible:ring-ring transition-ui duration-control relative flex size-10 items-center justify-center rounded-xl outline-none focus-visible:ring-2',
                  active
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {active && (
                  <motion.span
                    layoutId='studio-rail-active'
                    transition={MOTION_SPRING.snappy}
                    className='bg-card ring-border/70 shadow-raised dark:bg-accent absolute inset-0 rounded-xl ring-1 dark:ring-white/10'
                    aria-hidden='true'
                  />
                )}
                <Icon
                  className={cn('relative size-4.5', active && 'text-primary')}
                  weight={active ? 'fill' : 'regular'}
                  aria-hidden='true'
                />
              </Link>
            </RailTooltip>
          )
        })}
      </nav>

      <span className='bg-border/60 my-2.5 h-px w-6' aria-hidden='true' />

      <div className='flex flex-col items-center gap-1'>
        {showProjects && (
          <RailTooltip label={t('Projects')} shortcut='P'>
            <button
              type='button'
              aria-label={t('Projects')}
              aria-expanded={shell.projectsOpen}
              onClick={() => shell.setProjectsOpen(!shell.projectsOpen)}
              className={cn(
                'focus-visible:ring-ring transition-ui duration-control flex size-10 items-center justify-center rounded-xl outline-none focus-visible:ring-2',
                shell.projectsOpen
                  ? 'bg-primary/15 text-primary ring-primary/30 ring-1'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
            >
              <FolderClock className='size-4.5' aria-hidden='true' />
            </button>
          </RailTooltip>
        )}
        <QueuePopover compact side='right' align='start' />
      </div>

      <span className='flex-1' />

      <div className='flex flex-col items-center gap-1'>
        <BalanceForecast compact side='right' align='end' />
        <NotificationPopover
          open={notifications.popoverOpen}
          onOpenChange={notifications.setPopoverOpen}
          unreadCount={notifications.unreadCount}
          activeTab={notifications.activeTab}
          onTabChange={notifications.setActiveTab}
          notices={notifications.notices}
          announcements={notifications.announcements}
          loading={notifications.loading}
          className='size-10 rounded-xl'
        />
        <ThemeToggleButton />
        <ShortcutsPopoverButton />
        {user ? (
          <>
            <RailTooltip label={t('Console')}>
              <Link
                to='/dashboard'
                aria-label={t('Console')}
                className='text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-ui duration-control flex size-10 items-center justify-center rounded-xl outline-none focus-visible:ring-2'
              >
                <LayoutDashboard className='size-4' aria-hidden='true' />
              </Link>
            </RailTooltip>
            <div className='pt-1'>
              <ProfileDropdown />
            </div>
          </>
        ) : (
          <RailTooltip label={t('Sign in')}>
            <button
              type='button'
              aria-label={t('Sign in')}
              onClick={() => workspace.requireAuthentication()}
              className='text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-ui duration-control flex size-10 items-center justify-center rounded-xl outline-none focus-visible:ring-2'
            >
              <LogIn className='size-4' aria-hidden='true' />
            </button>
          </RailTooltip>
        )}
      </div>
    </aside>
  )
}

/**
 * Compact single-row mobile top bar (`< md`), keeping the bottom edge free for
 * the floating Omni-Composer Dock while exposing tools, queue, balance, theme,
 * and profile in one tap.
 */
export function StudioMobileTopBar() {
  const { t } = useTranslation()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const shell = useStudioShell()
  const workspace = useCreateWorkspace()
  const user = useAuthStore((state) => state.auth.user)
  const showProjects = isCreateToolRoute(pathname) && shell !== null

  return (
    <header className='border-border/55 bg-sidebar/85 supports-backdrop-filter:bg-sidebar/70 flex h-11 shrink-0 items-center gap-1 border-b px-2 pt-[env(safe-area-inset-top,0px)] backdrop-blur-xl md:hidden'>
      <BrandMarkButton className='size-8 shrink-0' />
      <nav
        aria-label={t('Creation tools')}
        className='flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden'
      >
        {CREATE_NAV.map((item) => {
          const href = `/studio/${item.id}`
          const active = pathname.startsWith(href)
          const Icon = item.Icon
          return (
            <Link
              key={item.id}
              to={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'focus-visible:ring-ring transition-ui duration-control relative flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2',
                active
                  ? 'bg-card text-foreground ring-border/70 shadow-xs ring-1'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon
                className={cn('size-3.5', active && 'text-primary')}
                aria-hidden='true'
              />
              <span className={cn(!active && 'max-sm:sr-only')}>
                {t(item.labelKey)}
              </span>
            </Link>
          )
        })}
      </nav>
      <div className='flex shrink-0 items-center gap-0.5'>
        {showProjects && (
          <button
            type='button'
            aria-label={t('Projects')}
            aria-expanded={shell.projectsOpen}
            onClick={() => shell.setProjectsOpen(!shell.projectsOpen)}
            className={cn(
              'flex size-8 items-center justify-center rounded-lg transition-colors',
              shell.projectsOpen
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <FolderClock className='size-4' aria-hidden='true' />
          </button>
        )}
        {/* Icon-only on phones so the tool tabs keep their labels. */}
        <QueuePopover side='bottom' align='end' compact />
        <BalanceForecast compact />
        <ThemeToggleButton compactMobile />
        {user ? (
          <ProfileDropdown />
        ) : (
          <button
            type='button'
            aria-label={t('Sign in')}
            onClick={() => workspace.requireAuthentication()}
            className='text-muted-foreground hover:text-foreground flex size-8 items-center justify-center rounded-lg'
          >
            <LogIn className='size-4' aria-hidden='true' />
          </button>
        )}
      </div>
    </header>
  )
}
