import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { getMonitorChannelSummaries } from '../api'
import { formatMs, formatPercent } from '../lib/monitor'
import { AvailabilitySparkline, MonitorStatusDot } from './monitor-status'

/**
 * 1-hour availability, p95 latency and live keys of one channel. Every cell
 * shares one cached batch request to /api/monitor/channels/summary.
 */
export function ChannelHealthCell(props: { channelId: number }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['monitor', 'channel-summaries'],
    queryFn: getMonitorChannelSummaries,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const summary = query.data?.find(
    (item) => item.channel_id === props.channelId
  )
  if (!summary) {
    return <span className='text-muted-foreground text-xs'>-</span>
  }
  if (summary.attempts === 0) {
    return (
      <div className='text-muted-foreground flex w-36 items-center gap-1.5 text-xs'>
        <MonitorStatusDot status={summary.status} className='size-2' />
        <span>
          {summary.status === 'disabled' ? t('Disabled') : t('No traffic')}
        </span>
        <span className='ms-auto tabular-nums' title={t('Keys alive / total')}>
          {summary.keys_alive}/{summary.keys_total}
        </span>
      </div>
    )
  }
  return (
    <div className='flex w-36 min-w-0 flex-col gap-0.5'>
      <div className='flex items-center gap-1.5 text-xs tabular-nums'>
        <MonitorStatusDot status={summary.status} className='size-2' />
        <span>{formatPercent(summary.availability, 1)}</span>
        <span className='text-muted-foreground'>
          {formatMs(summary.latency_p95_ms)}
        </span>
        <span
          className='text-muted-foreground ms-auto'
          title={t('Keys alive / total')}
        >
          {summary.keys_alive}/{summary.keys_total}
        </span>
      </div>
      <AvailabilitySparkline values={summary.sparkline ?? []} className='h-4' />
    </div>
  )
}
