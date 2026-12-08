import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { AdminMcpSecretPage } from '@/features/admin-mcp/secret-page'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/admin/mcp/secret')({
  validateSearch: z.object({
    request: z.string().trim().min(1).optional().catch(undefined),
    reveal_channel: z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .catch(undefined),
  }),
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: AdminMcpSecretRoutePage,
})

function AdminMcpSecretRoutePage() {
  const search = Route.useSearch()
  return (
    <AdminMcpSecretPage
      requestId={search.request}
      revealChannel={search.reveal_channel}
    />
  )
}
