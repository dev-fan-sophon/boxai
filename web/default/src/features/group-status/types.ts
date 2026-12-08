import type { MonitorStatus } from '@/features/monitor/types'
import type { ModelHealth } from '@/features/performance-metrics/types'

/** Relay monitor health of the models a group can call, last 24 hours. */
export type GroupStatusGroup = {
  group: string
  status: MonitorStatus
  requests: number
  models: ModelHealth[]
}

export type GroupStatusResponse = {
  success: boolean
  message?: string
  data: GroupStatusGroup[]
}
