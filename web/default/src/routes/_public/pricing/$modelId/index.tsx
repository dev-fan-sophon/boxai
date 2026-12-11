import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { ModelDetails } from '@/features/pricing/components/model-details'
import { getModuleAccess } from '@/lib/nav-modules'
import { useAuthStore } from '@/stores/auth-store'

// The list's filters ride along so "Back" restores the list as it was.
const modelDetailsSearchSchema = z.object({
  search: z.string().optional(),
  sort: z.string().optional(),
  vendor: z.string().optional(),
  capability: z.string().optional(),
  endpointType: z.string().optional(),
  tag: z.string().optional(),
})

export const Route = createFileRoute('/_public/pricing/$modelId/')({
  validateSearch: modelDetailsSearchSchema,
  beforeLoad: async ({ context, location }) => {
    const access = await getModuleAccess(context.queryClient, 'pricing')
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
  component: ModelDetails,
})
