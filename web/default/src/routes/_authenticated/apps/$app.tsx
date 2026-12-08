import { createFileRoute, redirect } from '@tanstack/react-router'

import {
  AppsHub,
  type AppsHubTab,
} from '@/features/client-apps/components/apps-hub'

function isAppsHubTab(value: string): value is AppsHubTab {
  return value === 'connect' || value === 'desktop' || value === 'mcp'
}

function AppsHubRoutePage() {
  const { app } = Route.useParams()
  const resolvedApp: AppsHubTab = isAppsHubTab(app) ? app : 'connect'
  return <AppsHub app={resolvedApp} />
}

export const Route = createFileRoute('/_authenticated/apps/$app')({
  beforeLoad: ({ params }) => {
    if (!isAppsHubTab(params.app)) {
      throw redirect({
        to: '/apps/$app',
        params: { app: 'connect' },
        replace: true,
      })
    }
  },
  component: AppsHubRoutePage,
})
