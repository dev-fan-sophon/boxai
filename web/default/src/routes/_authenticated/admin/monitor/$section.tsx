import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { MonitorPage } from '@/features/monitor'
import { isMonitorSection } from '@/features/monitor/lib/monitor'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const monitorSearchSchema = z.object({
  model: z.string().optional(),
  channel: z.coerce.number().int().positive().optional().catch(undefined),
})

function MonitorRoutePage() {
  const { section } = Route.useParams()
  const search = Route.useSearch()
  if (!isMonitorSection(section)) return null
  return (
    <MonitorPage
      section={section}
      focusModel={search.model}
      focusChannel={search.channel}
    />
  )
}

export const Route = createFileRoute('/_authenticated/admin/monitor/$section')({
  beforeLoad: ({ params }) => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
    // The requests section was replaced by errors; keep old links working.
    if (params.section === 'requests') {
      throw redirect({
        to: '/admin/monitor/$section',
        params: { section: 'errors' },
        replace: true,
      })
    }
    if (!isMonitorSection(params.section)) {
      throw redirect({
        to: '/admin/monitor/$section',
        params: { section: 'overview' },
      })
    }
  },
  validateSearch: monitorSearchSchema,
  component: MonitorRoutePage,
})
