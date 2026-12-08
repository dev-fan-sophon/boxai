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

export const MODELS_SECTION_IDS = [
  'global',
  'routing-reliability',
  'gemini',
  'claude',
  'grok',
  'channel-affinity',
  'model-deployment',
] as const

export type ModelSectionId = (typeof MODELS_SECTION_IDS)[number]

export const MODELS_DEFAULT_SECTION: ModelSectionId = 'global'

export const MODELS_NAV_ITEMS: readonly SectionNavMeta<ModelSectionId>[] = [
  { id: 'global', titleKey: 'Global Model Configuration' },
  { id: 'routing-reliability', titleKey: 'Routing Reliability' },
  { id: 'gemini', titleKey: 'Gemini' },
  { id: 'claude', titleKey: 'Claude' },
  { id: 'grok', titleKey: 'Grok' },
  { id: 'channel-affinity', titleKey: 'Channel Affinity' },
  { id: 'model-deployment', titleKey: 'Model Deployment' },
] as const

export function getModelsSectionNavItems(t: TFunction) {
  return buildSectionNavItems(
    MODELS_NAV_ITEMS,
    '/system-settings/models',
    t,
    'path'
  )
}
