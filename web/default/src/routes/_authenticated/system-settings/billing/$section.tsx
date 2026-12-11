import { createFileRoute, redirect } from '@tanstack/react-router'

import { BillingSettings } from '@/features/system-settings/billing'
import {
  BILLING_DEFAULT_SECTION,
  BILLING_MOVED_SECTIONS,
  BILLING_SECTION_IDS,
} from '@/features/system-settings/billing/section-manifest'

export const Route = createFileRoute(
  '/_authenticated/system-settings/billing/$section'
)({
  beforeLoad: ({ params, location }) => {
    if (params.section === 'model-pricing') {
      const model = (location.search as { model?: unknown }).model
      throw redirect({
        to: '/models/$section',
        params: { section: 'metadata' },
        search: typeof model === 'string' && model ? { model } : {},
      })
    }
    const movedTab = BILLING_MOVED_SECTIONS[params.section]
    if (movedTab) {
      throw redirect({
        to: '/pricing-center/$tab',
        params: { tab: movedTab },
      })
    }
    const validSections = BILLING_SECTION_IDS as unknown as string[]
    if (!validSections.includes(params.section)) {
      throw redirect({
        to: '/system-settings/billing/$section',
        params: { section: BILLING_DEFAULT_SECTION },
      })
    }
  },
  component: BillingSettings,
})
