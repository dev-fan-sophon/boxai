import { createFileRoute } from '@tanstack/react-router'
import z from 'zod'

import { UnsubscribePage } from '@/features/email-unsubscribe'

export const Route = createFileRoute('/_public/unsubscribe')({
  validateSearch: z.object({ token: z.string().optional().catch('') }),
  component: UnsubscribeRoute,
})

function UnsubscribeRoute() {
  const { token } = Route.useSearch()
  return <UnsubscribePage token={token ?? ''} />
}
