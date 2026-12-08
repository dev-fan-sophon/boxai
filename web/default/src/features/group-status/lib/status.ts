import type {
  MonitorSeriesPoint,
  MonitorStatus,
} from '@/features/monitor/types'

import type { GroupStatusGroup } from '../types'

export type StatusTone = 'healthy' | 'slow' | 'down' | 'observing'

/** Maps a relay monitor status to the page's tone; degraded shows as slow. */
export function normalizeStatus(status: MonitorStatus): StatusTone {
  if (status === 'healthy' || status === 'down') return status
  if (status === 'degraded') return 'slow'
  return 'observing'
}

export function statusLabelKey(status: StatusTone): string {
  switch (status) {
    case 'healthy':
      return 'Healthy'
    case 'slow':
      return 'Slow'
    case 'down':
      return 'Down'
    default:
      return 'Observing'
  }
}

/** Heat cell tone of one monitor bucket. */
export function seriesCellTone(
  point: MonitorSeriesPoint
): StatusTone | 'empty' {
  if (!point.requests || point.availability == null) return 'empty'
  return normalizeStatus(point.status)
}

export function summarizeGroups(groups: GroupStatusGroup[]) {
  let healthy = 0
  let slow = 0
  let down = 0
  let observing = 0
  let totalModels = 0
  for (const g of groups) {
    for (const m of g.models ?? []) {
      totalModels++
      const tone = normalizeStatus(m.status)
      if (tone === 'healthy') healthy++
      else if (tone === 'slow') slow++
      else if (tone === 'down') down++
      else observing++
    }
  }
  return {
    groupCount: groups.length,
    healthy,
    slow,
    down,
    observing,
    totalModels,
  }
}

export function formatBucketRange(
  ts: number,
  bucketSeconds: number,
  locale?: string
): string {
  const start = new Date(ts * 1000)
  const end = new Date((ts + bucketSeconds) * 1000)
  const fmt = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return `${fmt.format(start)} – ${fmt.format(end)}`
}
