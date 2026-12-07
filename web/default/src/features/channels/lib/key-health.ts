import type { StatusVariant } from '@/components/status-badge'

import type { KeyHealthStatus, KeyHealthSummary } from '../types'

export const KEY_HEALTH_STATUS_CONFIG: Record<
  KeyHealthStatus,
  { labelKey: string; variant: StatusVariant }
> = {
  healthy: { labelKey: 'Healthy', variant: 'success' },
  resting: { labelKey: 'Resting', variant: 'warning' },
  disabled: { labelKey: 'Disabled', variant: 'danger' },
  probing: { labelKey: 'Probing', variant: 'info' },
}

/** Failure classes reported by the backend, mapped to i18n keys. */
export const KEY_REST_REASON_KEYS: Record<string, string> = {
  rate_limit: 'Rate limited',
  server_error: 'Upstream error',
  quota_exhausted: 'Quota exhausted',
  insufficient_credit: 'Insufficient credit',
  credential: 'Credential rejected',
  model_unsupported: 'Model not supported',
}

/**
 * Formats the time left until a unix-seconds deadline as `1h 02m`, `4m 05s`
 * or `12s`. Past deadlines return an empty string.
 */
export function formatRestCountdown(untilSeconds: number, nowMs: number) {
  const remaining = Math.ceil(untilSeconds - nowMs / 1000)
  if (remaining <= 0) return ''
  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const seconds = remaining % 60
  const pad = (value: number) => value.toString().padStart(2, '0')
  if (hours > 0) return `${hours}h ${pad(minutes)}m`
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`
  return `${seconds}s`
}

/** Badge colour for an alive/total key summary. */
export function keyHealthSummaryVariant(
  summary: KeyHealthSummary
): StatusVariant {
  if (summary.total === 0 || summary.alive === summary.total) return 'success'
  if (summary.alive === 0) return 'danger'
  return 'warning'
}
