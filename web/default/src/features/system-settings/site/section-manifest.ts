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

export const SITE_SECTION_IDS = [
  'system-info',
  'notice',
  'header-navigation',
  'sidebar-modules',
] as const

export type SiteSectionId = (typeof SITE_SECTION_IDS)[number]

export const SITE_DEFAULT_SECTION: SiteSectionId = 'system-info'

export const SITE_NAV_ITEMS: readonly SectionNavMeta<SiteSectionId>[] = [
  { id: 'system-info', titleKey: 'System Information' },
  { id: 'notice', titleKey: 'System Notice' },
  { id: 'header-navigation', titleKey: 'Header navigation' },
  { id: 'sidebar-modules', titleKey: 'Sidebar modules' },
] as const

export function getSiteSectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    SITE_NAV_ITEMS,
    '/system-settings/site',
    t,
    'path'
  )
}
