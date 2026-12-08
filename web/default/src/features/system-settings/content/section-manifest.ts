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

export const CONTENT_SECTION_IDS = [
  'dashboard',
  'announcements',
  'api-info',
  'faq',
  'uptime-kuma',
  'chat',
  'drawing',
] as const

export type ContentSectionId = (typeof CONTENT_SECTION_IDS)[number]

export const CONTENT_DEFAULT_SECTION: ContentSectionId = 'dashboard'

export const CONTENT_NAV_ITEMS: readonly SectionNavMeta<ContentSectionId>[] = [
  { id: 'dashboard', titleKey: 'Data Dashboard' },
  { id: 'announcements', titleKey: 'Announcements' },
  { id: 'api-info', titleKey: 'API Addresses' },
  { id: 'faq', titleKey: 'FAQ' },
  { id: 'uptime-kuma', titleKey: 'Uptime Kuma' },
  { id: 'chat', titleKey: 'Chat Presets' },
  { id: 'drawing', titleKey: 'Drawing' },
] as const

export function getContentSectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    CONTENT_NAV_ITEMS,
    '/system-settings/content',
    t,
    'path'
  )
}
