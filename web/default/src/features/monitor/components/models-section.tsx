import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getMonitorModel, getMonitorOverview } from '../api'
import { monitorRefetchInterval } from '../hooks/use-monitor-stream'
import {
  formatCountdown,
  formatMs,
  formatPercent,
  restingSecondsLeft,
} from '../lib/monitor'
import type {
  MonitorChannelNode,
  MonitorKeyNode,
  MonitorModelSummary,
  MonitorTierNode,
  MonitorWindowName,
} from '../types'
import {
  AvailabilitySparkline,
  MonitorStatusBadge,
  MonitorStatusDot,
} from './monitor-status'

type ModelsSectionProps = {
  window: MonitorWindowName
  live: boolean
  focusModel?: string
}

type ModelFilter = 'all' | 'issues' | 'slow'

function isModelIssue(model: MonitorModelSummary): boolean {
  return model.stats.status === 'down' || model.stats.status === 'degraded'
}

function isSlowFirstToken(model: MonitorModelSummary): boolean {
  return model.stats.ttft_p95_ms > model.targets.ttft_p95_target_ms
}

export function ModelsSection(props: ModelsSectionProps) {
  const { t } = useTranslation()
  const [search, setSearch] = useState(props.focusModel ?? '')
  const [filter, setFilter] = useState<ModelFilter>('all')
  const query = useQuery({
    queryKey: ['monitor', 'overview', props.window],
    queryFn: () => getMonitorOverview(props.window),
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

  const models = query.data.models
  if (models.length === 0) {
    return (
      <EmptyState
        title={t('No traffic in this window')}
        description={t('Models appear here once requests are relayed.')}
      />
    )
  }
  const issues = models.filter(isModelIssue)
  const slow = models.filter(isSlowFirstToken)
  const text = search.trim().toLowerCase()
  const byFilter: Record<ModelFilter, MonitorModelSummary[]> = {
    all: models,
    issues,
    slow,
  }
  const visible = byFilter[filter].filter(
    (model) => !text || model.model_name.toLowerCase().includes(text)
  )
  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          className='h-8 w-56'
          placeholder={t('Filter by model...')}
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
              label: t('All ({{count}})', { count: models.length }),
            },
            {
              value: 'issues',
              label: t('Issues ({{count}})', { count: issues.length }),
            },
            {
              value: 'slow',
              label: t('Slow first token ({{count}})', { count: slow.length }),
            },
          ]}
        />
      </div>
      {visible.length === 0 ? (
        <p className='text-muted-foreground text-sm'>{t('No models match')}</p>
      ) : (
        <div className='grid grid-cols-1 gap-4 xl:grid-cols-2'>
          {visible.map((model) => (
            <ModelCard
              key={model.model_name}
              summary={model}
              window={props.window}
              live={props.live}
              defaultOpen={model.model_name === props.focusModel}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function ModelCard(props: {
  summary: MonitorModelSummary
  window: MonitorWindowName
  live: boolean
  defaultOpen: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(props.defaultOpen)
  const isRoot =
    (useAuthStore((state) => state.auth.user?.role) ?? 0) >= ROLE.SUPER_ADMIN
  const stats = props.summary.stats
  const detail = useQuery({
    queryKey: ['monitor', 'model', props.summary.model_name, props.window],
    queryFn: () => getMonitorModel(props.summary.model_name, props.window),
    enabled: open,
    refetchInterval: monitorRefetchInterval(props.live),
  })

  return (
    <section className='bg-card ring-border flex min-w-0 flex-col rounded-2xl ring-1'>
      <button
        type='button'
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className='flex w-full flex-col gap-3 p-4 text-left'
      >
        <div className='flex items-start justify-between gap-2'>
          <h4
            className='min-w-0 truncate font-mono text-sm font-semibold'
            title={props.summary.model_name}
          >
            {props.summary.model_name}
          </h4>
          <MonitorStatusBadge status={stats.status} />
        </div>
        <div className='grid grid-cols-2 gap-2 text-xs sm:grid-cols-4'>
          <Metric
            label={t('Availability')}
            value={formatPercent(stats.availability)}
          />
          <Metric
            label={t('Non-stream p95')}
            value={formatMs(stats.latency_p95_ms)}
          />
          <Metric
            label={t('TTFT p95')}
            value={formatMs(stats.ttft_p95_ms)}
            warning={isSlowFirstToken(props.summary)}
          />
          <Metric label={t('Requests')} value={String(stats.requests)} />
        </div>
        <AvailabilitySparkline
          values={(props.summary.series ?? []).map((point) =>
            point.availability == null ? -1 : point.availability
          )}
        />
      </button>
      {open && (
        <div className='border-border/60 border-t p-4'>
          <div className='mb-3 flex flex-wrap items-center gap-2'>
            <Button
              variant='outline'
              size='sm'
              render={<Link to='/channels/model-routing' />}
            >
              {t('Model routing')}
            </Button>
            {isRoot && (
              <Button
                variant='outline'
                size='sm'
                render={
                  <Link
                    to='/pricing-center/$tab'
                    params={{ tab: 'models' }}
                    search={{ model: props.summary.model_name }}
                  />
                }
              >
                {t('Configure pricing')}
              </Button>
            )}
          </div>
          {detail.isLoading && <Skeleton className='h-24 w-full' />}
          {detail.isError && (
            <p className='text-destructive text-xs'>
              {t('Failed to load routing tree')}
            </p>
          )}
          {detail.data && (
            <p className='text-muted-foreground mb-3 text-xs'>
              {detail.data.routed
                ? t('Routed by its model route: tiers are tried in order.')
                : t('No model route: channels are tried by priority.')}
            </p>
          )}
          {detail.data && (
            <ul className='flex flex-col gap-4' aria-label={t('Routing tree')}>
              {(detail.data.tiers ?? []).map((tier) => (
                <li key={tier.tier}>
                  <p className='text-muted-foreground mb-2 text-xs font-medium'>
                    {tierName(tier, t)} ·{' '}
                    {t('{{share}} of traffic', {
                      share: formatPercent(tier.traffic_share * 100, 1),
                    })}
                    {tier.active && (
                      <StatusBadge
                        className='ml-2'
                        label={t('Active')}
                        variant='success'
                        size='sm'
                        copyable={false}
                      />
                    )}
                  </p>
                  <ul className='flex flex-col gap-2'>
                    {tier.channels.map((channel) => (
                      <ChannelNode key={channel.channel_id} channel={channel} />
                    ))}
                  </ul>
                </li>
              ))}
              {(detail.data.tiers ?? []).length === 0 && (
                <li className='text-muted-foreground text-xs'>
                  {t('No channels serve this model')}
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

function tierName(tier: MonitorTierNode, t: TFunction) {
  if (tier.tier === 'unrouted') return t('Not in route (no traffic)')
  if (tier.tier.startsWith('T')) {
    return t('Tier {{n}}', { n: tier.tier.slice(1) })
  }
  return t('Priority {{priority}}', { priority: tier.priority })
}

function Metric(props: { label: string; value: string; warning?: boolean }) {
  return (
    <div className='min-w-0'>
      <p className='text-muted-foreground truncate'>{props.label}</p>
      <p
        className={cn(
          'font-medium tabular-nums',
          props.warning && 'text-warning'
        )}
      >
        {props.value}
      </p>
    </div>
  )
}

function ChannelNode(props: { channel: MonitorChannelNode }) {
  const { t } = useTranslation()
  const channel = props.channel
  const route = channel.route
  const keys = channel.keys ?? []
  return (
    <li className='border-border/60 rounded-xl border p-3'>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <MonitorStatusDot status={channel.status} />
        <Link
          to='/admin/monitor/$section'
          params={{ section: 'channels' }}
          search={{ channel: channel.channel_id }}
          className='min-w-0 flex-1 truncate text-sm font-medium hover:underline'
        >
          #{channel.channel_id} {channel.name}
        </Link>
        <span className='text-muted-foreground text-xs tabular-nums'>
          {route && !route.routable && `${t('Unavailable')} · `}
          {route &&
            `${t('Weight {{weight}}', { weight: route.weight })} · ${t(
              '{{share}} planned',
              { share: formatPercent(route.share * 100, 0) }
            )} · `}
          {formatPercent(channel.stats.attempt_availability)} ·{' '}
          {formatMs(channel.stats.latency_p95_ms)} ·{' '}
          {t('{{share}} of traffic', {
            share: formatPercent(channel.traffic_share * 100, 1),
          })}
        </span>
      </div>
      <AvailabilitySparkline
        className='mt-2'
        values={channel.series.map((point) =>
          point.availability == null ? -1 : point.availability
        )}
      />
      {keys.length > 1 && (
        <ul
          className='mt-2 flex flex-wrap gap-1.5'
          aria-label={t('Keys of channel {{id}}', { id: channel.channel_id })}
        >
          {keys.map((key) => (
            <KeyChip key={key.index} keyNode={key} />
          ))}
        </ul>
      )}
    </li>
  )
}

export function KeyChip(props: { keyNode: MonitorKeyNode }) {
  const { t } = useTranslation()
  const key = props.keyNode
  const [now, setNow] = useState(() => Date.now())
  const resting = key.status === 'resting' && !!key.resting_until
  useEffect(() => {
    if (!resting) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [resting])
  const left = resting ? restingSecondsLeft(key.resting_until ?? 0, now) : 0

  return (
    <li
      className={cn(
        'border-border/60 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs tabular-nums',
        key.status === 'disabled' && 'text-muted-foreground'
      )}
      title={key.reason || undefined}
    >
      <MonitorStatusDot status={key.status} className='size-2' />
      {t('Key {{index}}', { index: key.index })}
      <span className='text-muted-foreground'>
        {formatPercent(key.traffic_share * 100, 0)}
      </span>
      {resting && left > 0 && <span>{formatCountdown(left)}</span>}
    </li>
  )
}
