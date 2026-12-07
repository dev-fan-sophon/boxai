import { useQuery } from '@tanstack/react-query'
import type { ComponentType, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Activity, AlertTriangle, Gauge, Shuffle } from '@/components/icons'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import { getMonitorOverview } from '../api'
import { monitorRefetchInterval } from '../hooks/use-monitor-stream'
import {
  budgetProgress,
  formatMs,
  formatPercent,
  statusTone,
} from '../lib/monitor'
import type { MonitorWindowName } from '../types'
import { IncidentList } from './incident-list'
import { MonitorHeatmap } from './monitor-heatmap'
import { MonitorStatusBadge } from './monitor-status'

type OverviewSectionProps = {
  window: MonitorWindowName
  live: boolean
  onSelectModel: (model: string) => void
}

const TONE_ICON: Record<string, IconBadgeTone> = {
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
  info: 'info',
  neutral: 'chart-4',
}

export function OverviewSection(props: OverviewSectionProps) {
  const { t } = useTranslation()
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
  const data = query.data
  if (!data) {
    return <Skeleton className='h-64 w-full rounded-2xl' />
  }

  const incidents = data.incidents ?? []
  const active = incidents.filter((i) => i.status === 'open')
  const resolved = incidents.filter((i) => i.status !== 'open')
  const openIncidents = active.length
  const global = data.global
  const slowModels = data.models
    .filter((m) => m.stats.ttft_p95_ms > m.targets.ttft_p95_target_ms)
    .sort((a, b) => b.stats.ttft_p95_ms - a.stats.ttft_p95_ms)

  return (
    <div className='flex flex-col gap-5'>
      <section className='bg-border ring-border grid grid-cols-1 gap-px overflow-hidden rounded-2xl ring-1 sm:grid-cols-2 lg:grid-cols-4'>
        <StatCard
          label={t('Availability')}
          value={formatPercent(global.availability, 3)}
          hint={t('SLO {{target}}', {
            target: formatPercent(data.targets.availability_target),
          })}
          icon={Activity}
          tone={TONE_ICON[statusTone(global.status)]}
          extra={<MonitorStatusBadge status={global.status} />}
        />
        <StatCard
          label={t('Error budget remaining')}
          value={`${budgetProgress(global.error_budget_remaining)}%`}
          hint={t('{{failed}} failed of {{eligible}} eligible requests', {
            failed: global.eligible - global.successes,
            eligible: global.eligible,
          })}
          icon={Gauge}
          tone={global.error_budget_remaining > 0.25 ? 'success' : 'warning'}
          extra={
            <Progress
              value={budgetProgress(global.error_budget_remaining)}
              aria-label={t('Error budget remaining')}
              className={cn(
                'w-full',
                global.error_budget_remaining > 0.25
                  ? '[&_[data-slot=progress-indicator]]:bg-success'
                  : '[&_[data-slot=progress-indicator]]:bg-warning'
              )}
            />
          }
        />
        <StatCard
          label={t('Failover rate')}
          value={formatPercent(global.failover_rate * 100)}
          hint={t('Non-stream p95 {{p95}} · TTFT p95 {{ttft}}', {
            p95: formatMs(global.latency_p95_ms),
            ttft: formatMs(global.ttft_p95_ms),
          })}
          icon={Shuffle}
          tone='info'
        />
        <StatCard
          label={t('Active incidents')}
          value={String(openIncidents)}
          hint={t('{{count}} requests in window', { count: global.requests })}
          icon={AlertTriangle}
          tone={openIncidents > 0 ? 'destructive' : 'success'}
        />
      </section>

      {slowModels.length > 0 && (
        <section className='border-warning/40 bg-warning/5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border px-4 py-3 text-sm'>
          <AlertTriangle className='text-warning h-4 w-4 shrink-0' />
          <span className='font-medium'>
            {t('TTFT p95 above target: {{count}}', {
              count: slowModels.length,
            })}
          </span>
          {slowModels.slice(0, 6).map((m) => (
            <button
              key={m.model_name}
              type='button'
              className='hover:bg-warning/10 rounded-md px-1.5 py-0.5 font-mono text-xs'
              onClick={() => props.onSelectModel(m.model_name)}
            >
              {m.model_name}{' '}
              <span className='text-warning tabular-nums'>
                {formatMs(m.stats.ttft_p95_ms)}
              </span>
              <span className='text-muted-foreground'>
                {' / '}
                {formatMs(m.targets.ttft_p95_target_ms)}
              </span>
            </button>
          ))}
          {slowModels.length > 6 && (
            <span className='text-muted-foreground text-xs'>
              {t('and {{count}} more', { count: slowModels.length - 6 })}
            </span>
          )}
        </section>
      )}

      <section className='bg-card ring-border rounded-2xl p-4 ring-1 sm:p-5'>
        <h3 className='mb-3 text-sm font-semibold'>
          {t('Model availability')}
        </h3>
        <MonitorHeatmap
          models={data.models}
          bucketSeconds={data.window.bucket_seconds}
          onSelectModel={props.onSelectModel}
        />
      </section>

      <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
        <div className='border-b px-5 py-4'>
          <h3 className='text-sm font-semibold'>
            {t('Active incidents ({{count}})', { count: active.length })}
          </h3>
          {data.dropped > 0 && (
            <p className='text-muted-foreground mt-0.5 text-xs'>
              {t('{{count}} requests were not recorded (queue full)', {
                count: data.dropped,
              })}
            </p>
          )}
        </div>
        <IncidentList incidents={active} emptyText={t('No active incidents')} />
      </section>

      {resolved.length > 0 && (
        <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
          <h3 className='border-b px-5 py-4 text-sm font-semibold'>
            {t('Resolved in this window ({{count}})', {
              count: resolved.length,
            })}
          </h3>
          <IncidentList incidents={resolved} />
        </section>
      )}
    </div>
  )
}

function StatCard(props: {
  label: string
  value: string
  hint: string
  icon: ComponentType<{ className?: string }>
  tone: IconBadgeTone
  extra?: ReactNode
}) {
  return (
    <div className='bg-card flex min-w-0 flex-col gap-2 p-4 sm:p-5'>
      <div className='flex items-center justify-between gap-2'>
        <span className='text-muted-foreground text-xs font-medium'>
          {props.label}
        </span>
        <IconBadge tone={props.tone} size='stat'>
          <props.icon />
        </IconBadge>
      </div>
      <span className='text-2xl font-semibold tabular-nums'>{props.value}</span>
      {props.extra}
      <span className='text-muted-foreground truncate text-xs'>
        {props.hint}
      </span>
    </div>
  )
}
