import { createFileRoute, redirect } from '@tanstack/react-router'

import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/users/')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()

    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }

    const canViewAnalytics = hasPermission(
      auth.user,
      ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
      ADMIN_PERMISSION_ACTIONS.ANALYTICS
    )

    throw redirect({
      to: '/users/$section',
      params: { section: canViewAnalytics ? 'overview' : 'directory' },
    })
  },
})
