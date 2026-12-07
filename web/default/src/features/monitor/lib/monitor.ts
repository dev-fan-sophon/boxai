import type { PolicyEvent } from '@/features/system-settings/request-policies/api'
import type { Tone } from '@/lib/tone'

import type { MonitorStatus, MonitorStreamEvent, RelayAttempt } from '../types'

export const MONITOR_SECTIONS = [
  'overview',
  'models',
  'channels',
  'requests',
  'sla',
] as const
export type MonitorSectionId = (typeof MONITOR_SECTIONS)[number]

export function isMonitorSection(value: string): value is MonitorSectionId {
  return (MONITOR_SECTIONS as readonly string[]).includes(value)
}

const STATUS_TONE: Record<MonitorStatus, Tone> = {
  healthy: 'success',
  degraded: 'warning',
  resting: 'warning',
  down: 'danger',
  disabled: 'danger',
  no_traffic: 'neutral',
}

export function statusTone(status: MonitorStatus): Tone {
  return STATUS_TONE[status] ?? 'neutral'
}

const STATUS_LABEL: Record<MonitorStatus, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  down: 'Down',
  no_traffic: 'No traffic',
  resting: 'Resting',
  disabled: 'Disabled',
}

export function statusLabelKey(status: MonitorStatus): string {
  return STATUS_LABEL[status] ?? 'No traffic'
}

/** Percentage with up to `digits` decimals, or an em dash without data. */
export function formatPercent(
  value: number | null | undefined,
  digits = 2
): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${Number(value.toFixed(digits))}%`
}

export function formatMs(value: number | null | undefined): string {
  if (!value || !Number.isFinite(value)) return '—'
  if (value < 1000) return `${Math.round(value)} ms`
  return `${Number((value / 1000).toFixed(value < 10000 ? 2 : 1))} s`
}

/** Remaining error budget (1 = untouched) clamped to a 0-100 progress value. */
export function budgetProgress(remaining: number): number {
  if (!Number.isFinite(remaining)) return 0
  return Math.round(Math.min(Math.max(remaining, 0), 1) * 100)
}

/** Whole seconds left until `until` (unix seconds), never negative. */
export function restingSecondsLeft(until: number, nowMs: number): number {
  if (!until) return 0
  return Math.max(0, Math.ceil(until - nowMs / 1000))
}

export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * Parses one SSE message block of the monitor stream into its event name and
 * change list. Comment-only blocks (pings) return null.
 */
export function parseMonitorStreamBlock(
  block: string
): { event: string; changes: MonitorStreamEvent[] } | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trim())
  }
  if (data.length === 0) return null
  try {
    const parsed: unknown = JSON.parse(data.join('\n'))
    return {
      event,
      changes: Array.isArray(parsed) ? (parsed as MonitorStreamEvent[]) : [],
    }
  } catch {
    return null
  }
}

/** Previous month first, then the 11 before it, as YYYY-MM (UTC). */
export function recentMonths(now: Date, count = 12): string[] {
  const months: string[] = []
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    months.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    )
  }
  return months
}

/** Sparkline points; -1 (no traffic) entries become null gaps. */
export function sparklineData(values: number[] | null | undefined) {
  return (values ?? []).map((value, index) => ({
    index,
    value: value < 0 ? null : value,
  }))
}

/**
 * Rebuilds a decision record from stored attempts so the request policy
 * timeline can render an attempt chain: each attempt becomes a channel
 * selection followed by its outcome.
 */
export function attemptsToPolicyEvents(
  attempts: RelayAttempt[]
): PolicyEvent[] {
  const events: PolicyEvent[] = []
  for (const attempt of attempts) {
    const start = Math.max(attempt.elapsed_ms - attempt.latency_ms, 0)
    events.push({
      attempt: attempt.attempt,
      channel_id: attempt.channel_id,
      group: attempt.user_group || undefined,
      elapsed_ms: start,
      decision: {
        action: 'attempt',
        reason: 'channel_selected',
        source: 'routing',
      },
    })
    if (attempt.success) {
      events.push({
        attempt: attempt.attempt,
        channel_id: attempt.channel_id,
        elapsed_ms: attempt.elapsed_ms,
        decision: {
          action: 'success',
          reason: 'request_completed',
          source: 'upstream',
        },
      })
      continue
    }
    events.push({
      attempt: attempt.attempt,
      channel_id: attempt.channel_id,
      status: attempt.status_code || undefined,
      error_code: attempt.error_code || undefined,
      elapsed_ms: attempt.elapsed_ms,
      decision: attempt.is_final
        ? { action: 'stop', reason: 'request_failed', source: 'system' }
        : { action: 'failure', reason: 'upstream_failure', source: 'upstream' },
    })
  }
  return events
}
