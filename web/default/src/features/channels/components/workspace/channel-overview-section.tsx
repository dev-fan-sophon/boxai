import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { getMonitorChannel } from '@/features/monitor/api'
import { IncidentList } from '@/features/monitor/components/incident-list'
import {
  AvailabilitySparkline,
  MonitorStatusBadge,
} from '@/features/monitor/components/monitor-status'
import { formatMs, formatPercent } from '@/features/monitor/lib/monitor'
import type { MonitorWindowName } from '@/features/monitor/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'

import type { Channel } from '../../types'

const RECENT_ERROR_LIMIT = 8

/** Health, traffic and recent failures of one channel over a window. */
export function ChannelOverviewSection(props: {
  channel: Channel
  window: MonitorWindowName
  onWindowChange: (window: MonitorWindowName) => void
}) {
  const { t, i18n } = useTranslation()
  const query = useQuery({
    queryKey: ['monitor', 'channel', props.channel.id, props.window],
    queryFn: () => getMonitorChannel(props.channel.id, props.window),
    retry: false,
    refetchInterval: 60_000,
  })
  const fmt = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    { dateStyle: 'short', timeStyle: 'medium' }
  )
  const detail = query.data
  const stats = detail?.channel.stats
  const errors = (detail?.recent_errors ?? []).slice(0, RECENT_ERROR_LIMIT)
  const metrics = [
    {
      label: t('Attempt availability'),
      value: formatPercent(stats?.attempt_availability ?? null, 2),
    },
    { label: t('Attempts'), value: stats ? String(stats.attempts) : '-' },
    {
      label: t('Non-stream p95 latency'),
      value: formatMs(stats?.latency_p95_ms),
    },
    { label: t('TTFT p95'), value: formatMs(stats?.ttft_p95_ms) },
    {
      label: t('Total consumption'),
      value: formatQuotaWithCurrency(props.channel.used_quota || 0, {
        digitsLarge: 2,
        digitsSmall: 4,
        abbreviate: true,
      }),
    },
  ]

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          {detail && <MonitorStatusBadge status={detail.channel.status} />}
          {query.isError && (
            <span className='text-destructive text-xs'>
              {t('Failed to load channel health')}
            </span>
          )}
        </div>
        <SegmentedControl<MonitorWindowName>
          size='sm'
          aria-label={t('Window')}
          value={props.window}
          onValueChange={props.onWindowChange}
          options={[
            { value: '1h', label: '1h' },
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
          ]}
        />
      </div>

      <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5'>
        {metrics.map((metric) => (
          <div key={metric.label} className='rounded-lg border p-3'>
            <p className='text-muted-foreground truncate text-xs'>
              {metric.label}
            </p>
            <p className='mt-1 text-lg font-semibold tabular-nums'>
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      {detail && (stats?.attempts ?? 0) > 0 && (
        <AvailabilitySparkline
          values={detail.channel.series.map((point) =>
            point.availability == null ? -1 : point.availability
          )}
          className='h-10'
        />
      )}

      <div className='grid gap-4 xl:grid-cols-2'>
        <div className='rounded-lg border'>
          <h4 className='border-b px-3 py-2 text-sm font-medium'>
            {t('Models in this window')}
          </h4>
          {(detail?.models ?? []).length === 0 ? (
            <p className='text-muted-foreground px-3 py-4 text-sm'>
              {t('No traffic in this window')}
            </p>
          ) : (
            <ul className='divide-y text-sm'>
              {(detail?.models ?? []).map((row) => (
                <li
                  key={row.model_name}
                  className='flex items-center gap-3 px-3 py-1.5'
                >
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>
                    {row.model_name}
                  </span>
                  <span className='text-xs tabular-nums'>
                    {formatPercent(row.stats.attempt_availability, 1)}
                  </span>
                  <span className='text-muted-foreground w-24 text-end text-xs tabular-nums'>
                    {t('{{count}} attempts', { count: row.stats.attempts })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className='rounded-lg border'>
          <h4 className='border-b px-3 py-2 text-sm font-medium'>
            {t('Recent errors')}
          </h4>
          {errors.length === 0 ? (
            <p className='text-muted-foreground px-3 py-4 text-sm'>
              {t('No errors in this window')}
            </p>
          ) : (
            <ul className='divide-y'>
              {errors.map((attempt) => (
                <li
                  key={attempt.id}
                  className='flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs'
                >
                  <span className='text-muted-foreground tabular-nums'>
                    {fmt.format(new Date(attempt.created_at * 1000))}
                  </span>
                  <Badge variant='destructive'>
                    {attempt.status_code || attempt.error_class}
                  </Badge>
                  <span className='font-mono'>{attempt.model_name}</span>
                  <span className='text-muted-foreground'>
                    {t('Key {{index}}', { index: attempt.key_index + 1 })}
                  </span>
                  <span
                    className='text-muted-foreground min-w-0 flex-1 truncate'
                    title={attempt.error_code}
                  >
                    {attempt.error_code}
                  </span>
                  <Link
                    to='/admin/usage-logs/$section'
                    params={{ section: 'common' }}
                    search={{
                      requestId: attempt.request_id,
                      startTime: (attempt.created_at - 3600) * 1000,
                    }}
                    className='text-primary hover:underline'
                  >
                    {attempt.request_id.slice(0, 12)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {(detail?.incidents ?? []).length > 0 && (
        <div className='overflow-hidden rounded-lg border'>
          <h4 className='border-b px-3 py-2 text-sm font-medium'>
            {t('Incidents')}
          </h4>
          <IncidentList incidents={detail?.incidents ?? []} />
        </div>
      )}
    </div>
  )
}
