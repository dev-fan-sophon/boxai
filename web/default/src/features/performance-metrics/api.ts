import type { MonitorWindowName } from '@/features/monitor/types'
import { api } from '@/lib/api'

import type { ModelHealthSummary } from './types'

/**
 * Relay monitor health of the catalog models, or of one model, over a
 * monitor window. Numbers match the admin monitor for the same window.
 */
export async function getModelHealth(
  window: MonitorWindowName,
  modelName?: string
): Promise<ModelHealthSummary> {
  const res = await api.get<{ success: boolean; data: ModelHealthSummary }>(
    '/api/model-health',
    { params: { window, model: modelName } }
  )
  return res.data.data
}
