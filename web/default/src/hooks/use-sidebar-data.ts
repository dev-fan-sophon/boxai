import { useTranslation } from 'react-i18next'

import {
  Activity,
  Bot,
  Box,
  Building2,
  FileText,
  HeartPulse,
  Key,
  LayoutDashboard,
  BadgeDollarSign,
  Radio,
  Route,
  Settings,
  Users,
  Wallet,
} from '@/components/icons'
import type { SidebarData } from '@/components/layout/types'
import { BoxAIConnectIcon } from '@/features/client-apps/icons'
import { ROLE } from '@/lib/roles'

/**
 * Root navigation groups for the application sidebar.
 *
 * Console side (`!inAdminWorkspace`): flat 6-item workspace (Workspace + Account).
 * Admin side (`inAdminWorkspace`): dedicated Admin navigation group.
 * Profile lives in SidebarAccountFooter and ProfileDropdown.
 */
export function useSidebarData(): SidebarData {
  const { t } = useTranslation()

  return {
    navGroups: [
      {
        id: 'workspace',
        title: t('Workspace'),
        items: [
          {
            title: t('Overview'),
            url: '/dashboard/overview',
            activeUrls: ['/dashboard'],
            configUrls: [
              '/dashboard',
              '/dashboard/overview',
              '/dashboard/models',
            ],
            icon: LayoutDashboard,
          },
          {
            title: t('API Keys'),
            url: '/keys',
            icon: Key,
          },
          {
            title: t('Usage'),
            url: '/usage/overview',
            activeUrls: ['/usage', '/usage-logs'],
            configUrls: [
              '/usage',
              '/usage/overview',
              '/usage/logs',
              '/usage/tasks',
              '/usage-logs',
              '/usage-logs/common',
              '/usage-logs/task',
            ],
            icon: Activity,
          },
        ],
      },
      {
        id: 'account',
        title: t('Account'),
        items: [
          {
            title: t('Billing'),
            url: '/billing',
            icon: Wallet,
          },
          {
            title: t('Rewards'),
            url: '/rewards',
            icon: BadgeDollarSign,
          },
          {
            title: t('Apps'),
            url: '/apps/connect',
            activeUrls: ['/apps', '/dashboard/connect'],
            configUrls: ['/apps', '/apps/connect'],
            icon: BoxAIConnectIcon,
          },
        ],
      },
      {
        id: 'admin',
        title: t('Admin'),
        items: [
          {
            // Platform-wide analytics (admin APIs); separate from console Analytics
            title: t('Site Analytics'),
            url: '/admin/analytics/models',
            activeUrls: ['/admin/analytics'],
            icon: Activity,
            requiredRole: ROLE.ADMIN,
          },
          {
            // Platform-wide usage logs (admin APIs); separate from console Usage Logs
            title: t('Site Usage Logs'),
            url: '/admin/usage-logs/common',
            activeUrls: ['/admin/usage-logs'],
            icon: FileText,
            requiredRole: ROLE.ADMIN,
          },
          {
            // Availability / SLA monitoring (admin APIs)
            title: t('Monitor'),
            url: '/admin/monitor/overview',
            activeUrls: ['/admin/monitor'],
            icon: HeartPulse,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Ebox workspaces'),
            url: '/admin/ebox',
            icon: Building2,
            requiredRole: ROLE.ADMIN,
          },
          {
            // Lets an AI agent run these admin pages (controller/admin_mcp.go)
            title: 'Admin MCP',
            url: '/admin/mcp',
            activeUrls: ['/admin/mcp'],
            icon: Bot,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Channels'),
            url: '/channels',
            icon: Radio,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Model routing'),
            url: '/channels/model-routing',
            icon: Route,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Models'),
            url: '/models/metadata',
            activeUrls: ['/models'],
            icon: Box,
            requiredRole: ROLE.ADMIN,
          },
          {
            // Commerce surface: model pricing (root) + redemption / top-up
            // reviews (admin+). Entry is admin-visible; tab-level guards keep
            // pricing/payment tabs root-only.
            title: t('Pricing Center'),
            url: '/pricing-center',
            activeUrls: ['/pricing-center'],
            configUrls: [
              '/pricing-center',
              '/pricing-center/redemption',
              '/pricing-center/rewards',
              '/pricing-center/topup-reviews',
            ],
            icon: BadgeDollarSign,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('Users'),
            url: '/users',
            activeUrls: ['/users'],
            icon: Users,
            requiredRole: ROLE.ADMIN,
          },
          {
            // Nested drill-in also hosts inspiration templates (Content) and
            // cluster System Info (Operations). Keep a single root entry.
            title: t('System Settings'),
            url: '/system-settings/site',
            activeUrls: ['/system-settings'],
            icon: Settings,
            requiredRole: ROLE.SUPER_ADMIN,
          },
        ],
      },
    ],
  }
}
