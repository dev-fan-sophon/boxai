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

export const SECURITY_SECTION_IDS = [
  'rate-limit',
  'route-throttling',
  'trusted-proxies',
  'edge-protection',
  'sensitive-words',
  'ssrf',
  'token-limits',
] as const

export type SecuritySectionId = (typeof SECURITY_SECTION_IDS)[number]

export const SECURITY_DEFAULT_SECTION: SecuritySectionId = 'rate-limit'

export const SECURITY_NAV_ITEMS: readonly SectionNavMeta<SecuritySectionId>[] =
  [
    { id: 'rate-limit', titleKey: 'Rate Limiting' },
    { id: 'route-throttling', titleKey: 'Route Throttling' },
    { id: 'trusted-proxies', titleKey: 'Trusted Proxies' },
    { id: 'edge-protection', titleKey: 'Edge Protection' },
    { id: 'sensitive-words', titleKey: 'Sensitive Words' },
    { id: 'ssrf', titleKey: 'SSRF Protection' },
    { id: 'token-limits', titleKey: 'Token Limits' },
  ] as const

export function getSecuritySectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    SECURITY_NAV_ITEMS,
    '/system-settings/security',
    t,
    'path'
  )
}
