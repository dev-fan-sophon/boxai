import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { ArrowLeft } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'

import { getMonitorChannel, getMonitorChannelSummaries } from '../api'
import { monitorRefetchInterval } from '../hooks/use-monitor-stream'
import { formatMs, formatPercent } from '../lib/monitor'
import type {
  MonitorChannelSummary,
  MonitorStatus,
  MonitorWindowName,
} from '../types'
import { IncidentList } from './incident-list'
import { KeyQuotaChip } from './key-quota-chip'
import { KeyChip } from './models-section'
import {
  AvailabilitySparkline,
  MonitorStatusBadge,
  MonitorStatusDot,
} from './monitor-status'

type ChannelFilter = 'all' | 'issues' | 'idle'

/** Problems first, then busiest; a stable order keeps rows from jumping. */
const STATUS_RANK: Record<MonitorStatus, number> = {
  down: 0,
  disabled: 1,
  degraded: 2,
  resting: 3,
  healthy: 4,
  no_traffic: 5,
}

function isChannelIssue(status: MonitorStatus): boolean {
  return STATUS_RANK[status] <= STATUS_RANK.resting
}

export function ChannelsSection(props: {
  window: MonitorWindowName
  live: boolean
  focusChannel?: number
}) {
  if (props.focusChannel) {
    return (
      <ChannelDetail
        channelId={props.focusChannel}
        window={props.window}
        live={props.live}
      />
    )
  }
  return <ChannelTable live={props.live} />
}

function ChannelTable(props: { live: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ChannelFilter>('all')
  const query = useQuery({
    queryKey: ['monitor', 'channel-summaries'],
    queryFn: getMonitorChannelSummaries,
    refetchInterval: monitorRefetchInterval(props.live),
  })
  if (query.isError) {
    return (
      <ErrorState
        className='min-h-[200px] border border-dashed'
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!query.data) return <Skeleton className='h-64 w-full rounded-2xl' />

  const all = [...query.data].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      b.attempts - a.attempts ||
      a.channel_id - b.channel_id
  )
  const issues = all.filter((c) => isChannelIssue(c.status))
  const idle = all.filter((c) => c.attempts === 0)
  const text = search.trim().toLowerCase()
  const byFilter: Record<ChannelFilter, MonitorChannelSummary[]> = {
    all,
    issues,
    idle,
  }
  const visible = byFilter[filter].filter(
    (c) =>
      !text ||
      c.name.toLowerCase().includes(text) ||
      String(c.channel_id) === text
  )

  return (
    <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
      <div className='flex flex-wrap items-center gap-2 border-b px-4 py-3'>
        <h3 className='me-auto text-sm font-semibold'>
          {t('Channel health (last hour)')}
        </h3>
        <Input
          className='h-8 w-48'
          placeholder={t('Filter by name or ID...')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SegmentedControl
          size='sm'
          aria-label={t('Status')}
          value={filter}
          onValueChange={setFilter}
          options={[
            {
              value: 'all',
              label: t('All ({{count}})', { count: all.length }),
            },
            {
              value: 'issues',
              label: t('Issues ({{count}})', { count: issues.length }),
            },
            {
              value: 'idle',
              label: t('No traffic ({{count}})', { count: idle.length }),
            },
          ]}
        />
      </div>
      {visible.length === 0 ? (
        <p className='text-muted-foreground px-5 py-6 text-sm'>
          {t('No channels match')}
        </p>
      ) : (
        <ul className='divide-border divide-y'>
          {visible.map((channel) => (
            <li key={channel.channel_id}>
              <button
                type='button'
                className='hover:bg-muted/50 grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left sm:grid-cols-[minmax(0,1fr)_7rem_5rem_5rem_7rem_8rem]'
                onClick={() =>
                  void navigate({
                    to: '/admin/monitor/$section',
                    params: { section: 'channels' },
                    search: { channel: channel.channel_id },
                  })
                }
              >
                <span className='flex min-w-0 items-center gap-2 text-sm'>
                  <MonitorStatusDot status={channel.status} />
                  <span className='truncate font-medium'>
                    #{channel.channel_id} {channel.name}
                  </span>
                </span>
                <MonitorStatusBadge
                  status={channel.status}
                  className='justify-self-end sm:justify-self-start'
                />
                <ChannelMetric
                  label={t('Availability')}
                  value={formatPercent(channel.availability, 1)}
                />
                <ChannelMetric
                  label={t('Non-stream p95')}
                  value={formatMs(channel.latency_p95_ms)}
                />
                <span className='hidden items-center gap-1.5 sm:flex'>
                  <ChannelMetric
                    label={t('Keys')}
                    value={`${channel.keys_alive}/${channel.keys_total}`}
                  />
                  <KeyQuotaChip summary={channel.quota} />
                </span>
                <ChannelSpark channel={channel} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ChannelMetric(props: { label: string; value: string }) {
  return (
    <span className='hidden text-xs tabular-nums sm:block'>
      <span className='sr-only'>{props.label}: </span>
      {props.value}
    </span>
  )
}

function ChannelSpark(props: { channel: MonitorChannelSummary }) {
  const { t } = useTranslation()
  if (props.channel.attempts === 0) {
    return (
      <span className='text-muted-foreground hidden text-xs sm:block'>
        {t('No traffic')}
      </span>
    )
  }
  return (
    <AvailabilitySparkline
      values={props.channel.sparkline ?? []}
      className='hidden h-5 sm:block'
    />
  )
}

function ChannelDetail(props: {
  channelId: number
  window: MonitorWindowName
  live: boolean
}) {
  const { t, i18n } = useTranslation()
  const query = useQuery({
    queryKey: ['monitor', 'channel', props.channelId, props.window],
    queryFn: () => getMonitorChannel(props.channelId, props.window),
    refetchInterval: monitorRefetchInterval(props.live),
  })
  const back = (
    <Button
      variant='ghost'
      size='sm'
      className='self-start'
      render={
        <Link to='/admin/monitor/$section' params={{ section: 'channels' }} />
      }
    >
      <ArrowLeft className='me-1 h-4 w-4' />
      {t('All channels')}
    </Button>
  )
  if (query.isError) {
    return (
      <div className='flex flex-col gap-3'>
        {back}
        <ErrorState
          className='min-h-[200px] border border-dashed'
          onRetry={() => void query.refetch()}
        />
      </div>
    )
  }
  if (!query.data) return <Skeleton className='h-64 w-full rounded-2xl' />

  const { channel, models, recent_errors, incidents, route_models } = query.data
  const stats = channel.stats
  const keys = channel.keys ?? []
  const fmt = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    {
      dateStyle: 'short',
      timeStyle: 'medium',
    }
  )

  return (
    <div className='flex flex-col gap-4'>
      {back}
      <section className='bg-card ring-border flex flex-col gap-4 rounded-2xl p-4 ring-1 sm:p-5'>
        <div className='flex flex-wrap items-center gap-2'>
          <MonitorStatusDot status={channel.status} />
          <h3 className='text-base font-semibold'>
            #{channel.channel_id} {channel.name}
          </h3>
          <MonitorStatusBadge status={channel.status} />
          <Button
            variant='outline'
            size='sm'
            className='ms-auto'
            render={<Link to='/channels' search={{ id: channel.channel_id }} />}
          >
            {t('Open in channels')}
          </Button>
        </div>
        <div className='grid grid-cols-2 gap-3 text-sm sm:grid-cols-4'>
          <DetailMetric
            label={t('Attempt availability')}
            value={formatPercent(stats.attempt_availability, 2)}
          />
          <DetailMetric
            label={t('Non-stream p95 latency')}
            value={formatMs(stats.latency_p95_ms)}
          />
          <DetailMetric
            label={t('TTFT p95')}
            value={formatMs(stats.ttft_p95_ms)}
          />
          <DetailMetric label={t('Attempts')} value={String(stats.attempts)} />
        </div>
        <AvailabilitySparkline
          values={channel.series.map((point) =>
            point.availability == null ? -1 : point.availability
          )}
          className='h-10'
        />
        {keys.length > 0 && (
          <div>
            <p className='text-muted-foreground mb-2 text-xs font-medium'>
              {t('Keys')}
            </p>
            <ul className='flex flex-wrap gap-1.5'>
              {keys.map((key) => (
                <KeyChip key={key.index} keyNode={key} />
              ))}
            </ul>
          </div>
        )}
      </section>

      <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
        <section className='bg-card ring-border rounded-2xl p-4 ring-1 sm:p-5'>
          <h4 className='mb-1 text-sm font-semibold'>
            {t('Used by model routes ({{count}})', {
              count: route_models?.length ?? 0,
            })}
          </h4>
          <p className='text-muted-foreground mb-3 text-xs'>
            {t('Disabling or deleting this channel affects these models.')}
          </p>
          {(route_models ?? []).length === 0 ? (
            <p className='text-muted-foreground text-sm'>
              {t('No model route lists this channel')}
            </p>
          ) : (
            <div className='flex flex-wrap gap-1.5'>
              {(route_models ?? []).map((name) => (
                <Link
                  key={name}
                  to='/admin/monitor/$section'
                  params={{ section: 'models' }}
                  search={{ model: name }}
                >
                  <Badge variant='outline' className='font-mono'>
                    {name}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className='bg-card ring-border rounded-2xl p-4 ring-1 sm:p-5'>
          <h4 className='mb-3 text-sm font-semibold'>
            {t('Models in this window')}
          </h4>
          {(models ?? []).length === 0 ? (
            <p className='text-muted-foreground text-sm'>
              {t('No traffic in this window')}
            </p>
          ) : (
            <ul className='divide-border divide-y text-sm'>
              {(models ?? []).map((row) => (
                <li
                  key={row.model_name}
                  className='flex items-center gap-3 py-1.5'
                >
                  <MonitorStatusDot status={row.stats.status} />
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>
                    {row.model_name}
                  </span>
                  <span className='text-xs tabular-nums'>
                    {formatPercent(row.stats.attempt_availability, 1)}
                  </span>
                  <span className='text-muted-foreground w-28 text-end text-xs whitespace-nowrap tabular-nums'>
                    {t('{{count}} attempts', { count: row.stats.attempts })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
        <h4 className='border-b px-5 py-3 text-sm font-semibold'>
          {t('Recent errors')}
        </h4>
        {(recent_errors ?? []).length === 0 ? (
          <p className='text-muted-foreground px-5 py-6 text-sm'>
            {t('No errors in this window')}
          </p>
        ) : (
          <ul className='divide-border divide-y'>
            {(recent_errors ?? []).map((attempt) => (
              <li
                key={attempt.id}
                className='flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 text-xs'
              >
                <span className='text-muted-foreground tabular-nums'>
                  {fmt.format(new Date(attempt.created_at * 1000))}
                </span>
                <Badge variant='destructive'>
                  {attempt.status_code || attempt.error_class}
                </Badge>
                <span className='font-mono'>{attempt.model_name}</span>
                <span className='text-muted-foreground'>
                  {t('Key {{index}}', { index: attempt.key_index })}
                </span>
                <span className='text-muted-foreground min-w-0 flex-1 truncate'>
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
      </section>

      <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
        <h4 className='border-b px-5 py-3 text-sm font-semibold'>
          {t('Incidents')}
        </h4>
        <IncidentList incidents={incidents ?? []} />
      </section>
    </div>
  )
}

function DetailMetric(props: { label: string; value: string }) {
  return (
    <div className='min-w-0'>
      <p className='text-muted-foreground truncate text-xs'>{props.label}</p>
      <p className='font-semibold tabular-nums'>{props.value}</p>
    </div>
  )
}
