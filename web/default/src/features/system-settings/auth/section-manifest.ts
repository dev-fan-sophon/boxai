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

export const AUTH_SECTION_IDS = [
  'basic-auth',
  'oauth',
  'passkey',
  'bot-protection',
  'custom-oauth',
] as const

export type AuthSectionId = (typeof AUTH_SECTION_IDS)[number]

export const AUTH_DEFAULT_SECTION: AuthSectionId = 'basic-auth'

export const AUTH_NAV_ITEMS: readonly SectionNavMeta<AuthSectionId>[] = [
  { id: 'basic-auth', titleKey: 'Basic Authentication' },
  { id: 'oauth', titleKey: 'OAuth Integrations' },
  { id: 'passkey', titleKey: 'Passkey Authentication' },
  { id: 'bot-protection', titleKey: 'Bot Protection' },
  { id: 'custom-oauth', titleKey: 'Custom OAuth' },
] as const

export function getAuthSectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    AUTH_NAV_ITEMS,
    '/system-settings/auth',
    t,
    'path'
  )
}
