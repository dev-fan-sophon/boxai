import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { AlertTriangle, HeartPulse, Timer } from '@/components/icons'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import type { MonitorSeriesPoint } from '@/features/monitor/types'
import { getModelHealth } from '@/features/performance-metrics/api'
import {
  formatLatency,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'

import type {
  LatencyTimePoint,
  UptimeDayPoint,
} from '../lib/performance-series'
import type { PricingModel } from '../types'
import { LatencyTrendChart, UptimeTrendChart } from './model-details-charts'

// Buckets the relay monitor rates below its availability or TTFT target.
function isIncidentBucket(point: MonitorSeriesPoint): boolean {
  return point.status === 'degraded' || point.status === 'down'
}

function toLatencySeries(
  series: MonitorSeriesPoint[],
  label: string
): LatencyTimePoint[] {
  return series
    .filter((point) => point.latency_p95_ms > 0)
    .map((point) => ({
      timestamp: new Date(point.ts * 1000).toISOString(),
      group: label,
      ttft_ms: point.latency_p95_ms,
    }))
}

function toUptimeSeries(series: MonitorSeriesPoint[]): UptimeDayPoint[] {
  return series.flatMap((point) =>
    point.availability == null
      ? []
      : [
          {
            date: new Date(point.ts * 1000).toISOString(),
            uptime_pct: Math.round(point.availability * 100) / 100,
            incidents: isIncidentBucket(point) ? 1 : 0,
            outage_minutes: 0,
          },
        ]
  )
}

/**
 * The model's last 24 hours as measured by the relay monitor: the same
 * availability and latency the admin monitor shows for the model.
 */
export function ModelDetailsPerformance(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const healthQuery = useQuery({
    queryKey: ['model-health', '24h', props.model.model_name],
    queryFn: () => getModelHealth('24h', props.model.model_name),
    staleTime: 60 * 1000,
  })
  const health = healthQuery.data?.models[0]
  const latencyLabel = t('Non-stream p95 latency')
  const latencySeries = useMemo(
    () => toLatencySeries(health?.series ?? [], latencyLabel),
    [health, latencyLabel]
  )
  const uptimeSeries = useMemo(
    () => toUptimeSeries(health?.series ?? []),
    [health]
  )

  if (healthQuery.isLoading) {
    return <Skeleton className='h-56 w-full rounded-2xl' />
  }

  if (!health) {
    return (
      <EmptyState
        icon={HeartPulse}
        title={t('Performance data is not yet available for this model.')}
      />
    )
  }

  const availability = health.availability ?? Number.NaN
  const incidentCount = uptimeSeries.reduce((s, p) => s + p.incidents, 0)

  return (
    <div className='flex flex-col gap-4'>
      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
        <StatCard
          compact
          surface='subtle'
          icon={HeartPulse}
          label={t('Availability')}
          value={formatUptimePct(availability)}
          hint={
            incidentCount > 0
              ? t('{{count}} incidents in the last 24 hours', {
                  count: incidentCount,
                })
              : t('No incidents in the last 24 hours')
          }
          valueClassName={getSuccessRateTextClass(availability)}
        />
        <StatCard
          compact
          surface='subtle'
          icon={Timer}
          label={latencyLabel}
          value={formatLatency(health.latency_p95_ms)}
        />
        <StatCard
          compact
          surface='subtle'
          icon={Timer}
          label={t('TTFT p95')}
          value={formatLatency(health.ttft_p95_ms)}
        />
      </div>

      <section>
        <SectionHeader
          icon={Timer}
          title={t('Latency trend (last 24h)')}
          description={latencyLabel}
        />
        <LatencyTrendChart series={latencySeries} />
      </section>

      <section>
        <SectionHeader
          icon={HeartPulse}
          title={t('Availability (last 24h)')}
          description={
            incidentCount > 0
              ? t(
                  'Request success rate; {{incidents}} incident buckets in the last 24 hours',
                  {
                    incidents: incidentCount,
                  }
                )
              : t('Request success rate sampled over the last 24 hours')
          }
          accent={
            incidentCount > 0 ? (
              <span className='text-warning inline-flex items-center gap-1'>
                <AlertTriangle className='size-3.5' />
                {t('{{count}} incidents', {
                  count: incidentCount,
                })}
              </span>
            ) : null
          }
        />
        <UptimeTrendChart series={uptimeSeries} />
      </section>
    </div>
  )
}

function SectionHeader(props: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  description?: string
  accent?: React.ReactNode
}) {
  const Icon = props.icon
  return (
    <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
      <div className='flex min-w-0 items-center gap-2'>
        <Icon className='text-muted-foreground size-3.5 shrink-0' />
        <div className='min-w-0'>
          <div className='text-foreground text-sm font-semibold'>
            {props.title}
          </div>
          {props.description && (
            <p className='text-muted-foreground text-xs'>{props.description}</p>
          )}
        </div>
      </div>
      {props.accent && (
        <div className='shrink-0 text-xs font-medium'>{props.accent}</div>
      )}
    </div>
  )
}
