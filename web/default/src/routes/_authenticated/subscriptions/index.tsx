import { createFileRoute, redirect } from '@tanstack/react-router'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

// Admin subscription plan management moved into the Pricing Center; regular
// users belong on their Billing subscriptions tab.
export const Route = createFileRoute('/_authenticated/subscriptions/')({
  beforeLoad: () => {
    const role = useAuthStore.getState().auth.user?.role
    if (role !== undefined && role >= ROLE.ADMIN) {
      throw redirect({
        to: '/pricing-center/$tab',
        params: { tab: 'subscriptions' },
      })
    }
    throw redirect({
      to: '/billing',
      search: { tab: 'subscription' },
    })
  },
})
