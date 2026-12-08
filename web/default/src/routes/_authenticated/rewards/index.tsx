import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { RewardsPage } from '@/features/rewards'

const rewardsSearchSchema = z.object({
  tab: z.enum(['campaigns', 'referral', 'checkin']).optional(),
})

function RewardsRouteComponent() {
  const { tab } = Route.useSearch()
  return <RewardsPage tab={tab} />
}

export const Route = createFileRoute('/_authenticated/rewards/')({
  validateSearch: rewardsSearchSchema,
  component: RewardsRouteComponent,
})
