import { createFileRoute, redirect } from '@tanstack/react-router'

import { Dashboard } from '@/features/dashboard'
import {
  DASHBOARD_SECTION_IDS,
  DASHBOARD_DEFAULT_SECTION,
} from '@/features/dashboard/section-manifest'

export const Route = createFileRoute('/_authenticated/dashboard/$section')({
  beforeLoad: ({ params }) => {
    if (
      params.section === 'models' ||
      params.section === 'users' ||
      params.section === 'flow'
    ) {
      throw redirect({
        to: '/usage/$tab',
        params: { tab: 'overview' },
        replace: true,
      })
    }
    if (params.section === 'connect') {
      throw redirect({
        to: '/apps/$app',
        params: { app: 'connect' },
        replace: true,
      })
    }
    if (params.section === 'desktop') {
      throw redirect({
        to: '/apps/$app',
        params: { app: 'desktop' },
        replace: true,
      })
    }
    const validSections = DASHBOARD_SECTION_IDS as unknown as string[]
    if (!validSections.includes(params.section)) {
      throw redirect({
        to: '/dashboard/$section',
        params: { section: DASHBOARD_DEFAULT_SECTION },
      })
    }
  },
  component: () => <Dashboard scope='self' />,
})
