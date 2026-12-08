/**
 * Route-facing section metadata, kept free of component imports.
 *
 * TanStack Router only code-splits a route's `component`; `beforeLoad` stays in
 * the entry bundle. Importing the section registry here would therefore drag
 * every settings panel into the JavaScript every anonymous visitor downloads.
 */
import type { TFunction } from 'i18next'

import {
  buildSectionNavItems,
  type SectionNavMeta,
} from '../utils/section-manifest-nav'

export const OPERATIONS_SECTION_IDS = [
  'behavior',
  'connect',
  'alerts',
  'email',
  'worker',
  'logs',
  'performance',
  'update-checker',
  // Cluster instances + background tasks (formerly top-level /system-info).
  'system-info',
] as const

export type OperationsSectionId = (typeof OPERATIONS_SECTION_IDS)[number]

export const OPERATIONS_DEFAULT_SECTION: OperationsSectionId = 'behavior'

export const OPERATIONS_NAV_ITEMS: readonly SectionNavMeta<OperationsSectionId>[] =
  [
    { id: 'connect', titleKey: 'Connect' },
    { id: 'behavior', titleKey: 'System Behavior' },
    { id: 'alerts', titleKey: 'Monitoring & Alerts' },
    { id: 'email', titleKey: 'SMTP Email' },
    { id: 'worker', titleKey: 'Worker Proxy' },
    { id: 'logs', titleKey: 'Log Maintenance' },
    { id: 'performance', titleKey: 'Performance' },
    { id: 'update-checker', titleKey: 'System maintenance' },
    { id: 'system-info', titleKey: 'System Info' },
  ] as const

export function getOperationsSectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    OPERATIONS_NAV_ITEMS,
    '/system-settings/operations',
    t,
    'path'
  )
}
