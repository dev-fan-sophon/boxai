import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { HeartPulse, Timer } from '@/components/icons'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { getModelHealth } from '@/features/performance-metrics/api'
import {
  formatLatency,
  formatUptimePct,
  getSuccessRateDotClass,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type { ModelHealth } from '@/features/performance-metrics/types'
import { cn } from '@/lib/utils'

const TOP_MODEL_LIMIT = 6

/**
 * Last 24 hours of the catalog models from the relay monitor; the numbers
 * match the admin monitor's 24h overview for the same models.
 */
export function PerformanceOverview() {
  const { t } = useTranslation()
  const healthQuery = useQuery({
    queryKey: ['model-health', '24h'],
    queryFn: () => getModelHealth('24h'),
    staleTime: 60 * 1000,
    retry: false,
  })

  const models = healthQuery.data?.models ?? []
  const global = healthQuery.data?.global
  const topModels = models.slice(0, TOP_MODEL_LIMIT)
  const loading = healthQuery.isLoading
  const hasData = models.length > 0
  const availability = global?.availability ?? Number.NaN

  if (!loading && !hasData) {
    return (
      <div className='text-muted-foreground overflow-hidden rounded-lg border px-4 py-3 text-center text-xs'>
        {t('No performance data available')}
      </div>
    )
  }

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 py-2.5 sm:px-5 sm:py-3'>
        {/* Title */}
        <div className='flex items-center gap-1.5'>
          <IconBadge tone='success' size='xs'>
            <HeartPulse />
          </IconBadge>
          <span className='text-xs font-semibold whitespace-nowrap'>
            {t('Performance health')}
          </span>
        </div>

        {/* Separator */}
        <div className='bg-border hidden h-4 w-px sm:block' />

        {/* 3 KPI inline metrics */}
        {loading ? (
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
            {['availability', 'latency', 'ttft'].map((key) => (
              <div key={key} className='flex items-center gap-1.5'>
                <Skeleton className='h-3 w-14' />
                <Skeleton className='h-4 w-16' />
              </div>
            ))}
          </div>
        ) : (
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
            <InlineMetric
              icon={HeartPulse}
              label={t('Availability')}
              value={formatUptimePct(availability)}
              valueClassName={getSuccessRateTextClass(availability)}
              tone='success'
            />
            <InlineMetric
              icon={Timer}
              label={t('Non-stream p95 latency')}
              value={formatLatency(global?.latency_p95_ms ?? 0)}
              tone='warning'
            />
            <InlineMetric
              icon={Timer}
              label={t('TTFT p95')}
              value={formatLatency(global?.ttft_p95_ms ?? 0)}
              tone='info'
            />
          </div>
        )}

        {/* Separator */}
        <div className='bg-border hidden h-4 w-px lg:block' />

        {/* Top models inline badges */}
        {!loading && hasData && (
          <div className='flex flex-wrap items-center gap-1.5'>
            {topModels.map((model) => (
              <ModelBadge key={model.model_name} model={model} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function InlineMetric(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  valueClassName?: string
  tone: IconBadgeTone
}) {
  const Icon = props.icon

  return (
    <div className='flex items-center gap-1.5'>
      <IconBadge tone={props.tone} size='xs'>
        <Icon />
      </IconBadge>
      <span className='text-muted-foreground text-2xs'>{props.label}</span>
      <span
        className={cn(
          'text-xs font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

function ModelBadge(props: { model: ModelHealth }) {
  const model = props.model
  const availability = model.availability ?? Number.NaN

  return (
    <span className='bg-muted/50 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1'>
      <span className='text-2xs max-w-[10rem] truncate font-mono'>
        {model.model_name}
      </span>
      <span
        className={cn(
          'size-1.5 rounded-full',
          getSuccessRateDotClass(availability)
        )}
        aria-hidden='true'
      />
      <span
        className={cn(
          'text-2xs font-semibold tabular-nums',
          getSuccessRateTextClass(availability)
        )}
      >
        {formatUptimePct(availability)}
      </span>
    </span>
  )
}
