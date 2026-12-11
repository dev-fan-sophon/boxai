import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { defaultPricingCenterTab } from '@/features/pricing-center/tabs'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/pricing-center/')({
  validateSearch: z.object({
    model: z.string().optional(),
  }),
  beforeLoad: ({ search }) => {
    const role = useAuthStore.getState().auth.user?.role
    if (role === undefined || role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
    // Old model pricing links carried the model name; pricing now lives on
    // the model.
    if (search.model) {
      throw redirect({
        to: '/models/$section',
        params: { section: 'metadata' },
        search: { model: search.model },
      })
    }
    throw redirect({
      to: '/pricing-center/$tab',
      params: { tab: defaultPricingCenterTab(role) },
    })
  },
})
