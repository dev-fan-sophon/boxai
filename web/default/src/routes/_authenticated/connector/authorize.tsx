import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { AuthorizationPage } from '@/features/client-authorization'

// Approval page for the legacy /api/v1/connector sign-in that earlier BoxAI
// Connect releases still use.
export const Route = createFileRoute('/_authenticated/connector/authorize')({
  validateSearch: z.object({
    request: z.string().trim().min(1).optional().catch(undefined),
  }),
  component: ConnectorAuthorizationPage,
})

function ConnectorAuthorizationPage() {
  const search = Route.useSearch()
  return <AuthorizationPage requestId={search.request} product='connector' />
}
