import { createFileRoute, redirect } from '@tanstack/react-router'

import { AppsHub } from '@/features/client-apps/components/apps-hub'
import type { ClientAppId } from '@/features/downloads/use-app-release'

function isClientAppId(value: string): value is ClientAppId {
  return value === 'connect' || value === 'desktop'
}

function AppsHubRoutePage() {
  const { app } = Route.useParams()
  const resolvedApp: ClientAppId = isClientAppId(app) ? app : 'connect'
  return <AppsHub app={resolvedApp} />
}

export const Route = createFileRoute('/_authenticated/apps/$app')({
  beforeLoad: ({ params }) => {
    if (!isClientAppId(params.app)) {
      throw redirect({
        to: '/apps/$app',
        params: { app: 'connect' },
        replace: true,
      })
    }
  },
  component: AppsHubRoutePage,
})
