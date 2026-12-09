import type { Tone } from '@/lib/tone'

import type { MonitorStatus, MonitorStreamEvent } from '../types'

export const MONITOR_SECTIONS = [
  'overview',
  'models',
  'channels',
  'errors',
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

/** Parses the data of a monitor stream event into its change list. */
export function parseMonitorChanges(data: string): MonitorStreamEvent[] {
  try {
    const parsed: unknown = JSON.parse(data)
    return Array.isArray(parsed) ? (parsed as MonitorStreamEvent[]) : []
  } catch {
    return []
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
