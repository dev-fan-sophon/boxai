import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { Billing } from '@/features/billing'

// `pay` is set by gateway return URLs; `show_history` is kept for the legacy
// /console/topup and Waffo return links, and now scrolls to the history block.
const billingSearchSchema = z.object({
  tab: z.enum(['wallet', 'subscription', 'history']).optional(),
  show_history: z.boolean().optional(),
  pay: z.enum(['success', 'fail', 'pending']).optional(),
  topup: z.boolean().optional(),
})

export const Route = createFileRoute('/_authenticated/billing/')({
  component: RouteComponent,
  validateSearch: billingSearchSchema,
})

function RouteComponent() {
  const { tab, show_history, pay, topup } = Route.useSearch()
  return (
    <Billing
      tab={tab}
      initialShowHistory={show_history}
      paymentResult={pay}
      initialTopup={topup}
    />
  )
}
