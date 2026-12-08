import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { Rankings } from '@/features/rankings'
import { getModuleAccess } from '@/lib/nav-modules'
import { useAuthStore } from '@/stores/auth-store'

const rankingsSearchSchema = z.object({
  period: z
    .enum(['today', 'week', 'month', 'year'])
    .optional()
    .catch(undefined),
})

export const Route = createFileRoute('/_public/rankings/')({
  validateSearch: rankingsSearchSchema,
  beforeLoad: async ({ context, location }) => {
    const access = await getModuleAccess(context.queryClient, 'rankings')
    if (!access.enabled) {
      throw redirect({ to: '/' })
    }
    if (access.requireAuth) {
      const { auth } = useAuthStore.getState()
      if (!auth.user) {
        throw redirect({
          to: '/sign-in',
          search: { redirect: location.href },
        })
      }
    }
  },
  component: Rankings,
})
