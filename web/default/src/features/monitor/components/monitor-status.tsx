import { useTranslation } from 'react-i18next'
import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts'

import { Badge } from '@/components/ui/badge'
import { toneDot } from '@/lib/tone'
import { cn } from '@/lib/utils'

import { sparklineData, statusLabelKey, statusTone } from '../lib/monitor'
import type { MonitorStatus } from '../types'

const BADGE_VARIANT = {
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
  info: 'secondary',
  neutral: 'secondary',
} as const

export function MonitorStatusBadge(props: {
  status: MonitorStatus
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Badge
      variant={BADGE_VARIANT[statusTone(props.status)]}
      className={cn('shrink-0', props.className)}
    >
      {t(statusLabelKey(props.status))}
    </Badge>
  )
}

/**
 * Status dot: disabled nodes render hollow, everything else solid in the
 * status tone.
 */
export function MonitorStatusDot(props: {
  status: MonitorStatus
  className?: string
}) {
  const { t } = useTranslation()
  const hollow = props.status === 'disabled'
  return (
    <span
      role='img'
      aria-label={t(statusLabelKey(props.status))}
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        hollow
          ? 'border-destructive border-2 bg-transparent'
          : toneDot(statusTone(props.status)),
        props.className
      )}
    />
  )
}

/** Availability sparkline; gaps mark buckets without traffic. */
export function AvailabilitySparkline(props: {
  values: number[]
  className?: string
}) {
  const data = sparklineData(props.values)
  if (!data.some((point) => point.value != null)) {
    return <div className={cn('bg-muted/60 h-px w-full', props.className)} />
  }
  return (
    <div className={cn('h-6 w-full', props.className)} aria-hidden='true'>
      <ResponsiveContainer width='100%' height='100%'>
        <LineChart
          data={data}
          margin={{ top: 2, right: 0, bottom: 2, left: 0 }}
        >
          <YAxis hide domain={[0, 100]} />
          <Line
            type='monotone'
            dataKey='value'
            stroke='var(--chart-1)'
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
