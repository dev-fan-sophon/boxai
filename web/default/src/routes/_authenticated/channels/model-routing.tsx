import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { ModelRouting } from '@/features/route-groups'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const modelRoutingSearchSchema = z.object({
  /** The selected model. */
  model: z.string().optional().catch(undefined),
})

export const Route = createFileRoute('/_authenticated/channels/model-routing')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()

    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({
        to: '/403',
      })
    }
  },
  validateSearch: modelRoutingSearchSchema,
  component: ModelRouting,
})
