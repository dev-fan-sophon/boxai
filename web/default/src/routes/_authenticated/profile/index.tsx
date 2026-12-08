import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { Profile } from '@/features/profile'

const profileSearchSchema = z.object({
  tab: z.enum(['general', 'security', 'preferences']).optional(),
})

function ProfileRouteComponent() {
  const { tab } = Route.useSearch()
  return <Profile tab={tab} />
}

export const Route = createFileRoute('/_authenticated/profile/')({
  validateSearch: profileSearchSchema,
  component: ProfileRouteComponent,
})
