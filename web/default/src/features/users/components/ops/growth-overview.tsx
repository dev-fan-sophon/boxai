import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import {
  BadgeDollarSign,
  CreditCard,
  TrendingUp,
  UserCheck,
  UserPlus,
  Wallet,
} from '@/components/icons'
import { StatCard, type StatCardDelta } from '@/components/stat-card'
import { DashboardSeriesChartView } from '@/features/dashboard/components/ui/dashboard-charts'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import { formatCurrencyUSD, formatNumber, formatQuota } from '@/lib/format'

import {
  getUserFunnel,
  getUserGrowthOverview,
  getUserRetention,
} from '../../api'
import {
  buildDaySeriesChart,
  buildOpsTimeRange,
  periodDelta,
} from '../../lib/ops'
import { FunnelPanel } from './funnel-panel'
import { RetentionPanel } from './retention-panel'

function periodChange(
  t: (key: string, options?: Record<string, unknown>) => string,
  current: number,
  previous: number
): StatCardDelta {
  const delta = periodDelta(current, previous)
  if (delta === null) {
    return { label: t('No comparable previous period'), tone: 'neutral' }
  }
  const rounded = Math.round(delta * 10) / 10
  if (rounded === 0) {
    return {
      label: t('Flat vs previous period'),
      tone: 'neutral',
      direction: 'flat',
    }
  }
  if (rounded > 0) {
    return {
      label: t('Up {{value}}% vs previous period', { value: rounded }),
      tone: 'success',
      direction: 'up',
    }
  }
  return {
    label: t('Down {{value}}% vs previous period', {
      value: Math.abs(rounded),
    }),
    tone: 'danger',
    direction: 'down',
  }
}

export function GrowthOverview(props: { days: number }) {
  const { t } = useTranslation()
  const range = useMemo(() => buildOpsTimeRange(props.days), [props.days])

  const overviewQuery = useQuery({
    queryKey: ['user-ops', 'overview', range],
    queryFn: async () => {
      const res = await getUserGrowthOverview(range)
      if (!res.success) {
        throw new Error(res.message || t('Failed to load growth overview'))
      }
      return res.data
    },
    staleTime: 60_000,
  })
  const funnelQuery = useQuery({
    queryKey: ['user-ops', 'funnel', range],
    queryFn: async () => {
      const res = await getUserFunnel(range)
      if (!res.success) {
        throw new Error(res.message || t('Failed to load data'))
      }
      return res.data ?? []
    },
    staleTime: 60_000,
  })
  const retentionQuery = useQuery({
    queryKey: ['user-ops', 'retention', range],
    queryFn: async () => {
      const res = await getUserRetention(range)
      if (!res.success) {
        throw new Error(res.message || t('Failed to load data'))
      }
      return res.data ?? []
    },
    staleTime: 60_000,
  })

  const overview = overviewQuery.data
  const current = overview?.current
  const previous = overview?.previous
  const trend = useMemo(() => overview?.trend ?? [], [overview])

  const growthChart = useMemo(
    () =>
      buildDaySeriesChart(
        trend,
        [
          {
            key: 'new_users',
            label: t('New users'),
            value: (row) => row.new_users,
          },
          {
            key: 'active_users',
            label: t('Active users'),
            value: (row) => row.active_users,
          },
          {
            key: 'paying_users',
            label: t('Paying users'),
            value: (row) => row.paying_users,
          },
        ],
        t('User growth')
      ),
    [trend, t]
  )

  const revenueChart = useMemo(
    () =>
      buildDaySeriesChart(
        trend,
        [
          {
            key: 'revenue',
            label: t('Revenue'),
            value: (row) => Math.round(row.revenue * 100) / 100,
          },
        ],
        t('Revenue')
      ),
    [trend, t]
  )

  const loading = overviewQuery.isLoading
  const error = overviewQuery.isError

  if (overviewQuery.isError && !overviewQuery.data) {
    return (
      <ErrorState
        title={t('Failed to load growth overview')}
        description={
          overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : undefined
        }
        onRetry={() => {
          void overviewQuery.refetch()
          void funnelQuery.refetch()
          void retentionQuery.refetch()
        }}
      />
    )
  }

  const cards = [
    {
      key: 'new-users',
      title: t('New users'),
      value: formatNumber(current?.new_users ?? 0),
      delta: periodChange(t, current?.new_users ?? 0, previous?.new_users ?? 0),
      icon: UserPlus,
      sparkline: trend.map((point) => point.new_users),
      iconTone: 'chart-1' as const,
    },
    {
      key: 'active-users',
      title: t('Active users'),
      value: formatNumber(current?.active_users ?? 0),
      delta: periodChange(
        t,
        current?.active_users ?? 0,
        previous?.active_users ?? 0
      ),
      icon: UserCheck,
      sparkline: trend.map((point) => point.active_users),
      iconTone: 'chart-2' as const,
    },
    {
      key: 'paying-users',
      title: t('Paying users'),
      value: formatNumber(current?.paying_users ?? 0),
      hint: t('{{count}} first-time buyers', {
        count: current?.new_paying_users ?? 0,
      }),
      icon: CreditCard,
      sparkline: trend.map((point) => point.paying_users),
      iconTone: 'chart-3' as const,
    },
    {
      key: 'revenue',
      title: t('Revenue'),
      value: formatCurrencyUSD(Math.round((current?.revenue ?? 0) * 100) / 100),
      delta: periodChange(t, current?.revenue ?? 0, previous?.revenue ?? 0),
      icon: BadgeDollarSign,
      sparkline: trend.map((point) => point.revenue),
      iconTone: 'chart-1' as const,
    },
    {
      key: 'arpu',
      title: t('ARPU / ARPPU'),
      value: `${formatCurrencyUSD(current?.arpu ?? 0)} / ${formatCurrencyUSD(current?.arppu ?? 0)}`,
      hint: t('{{count}} paid orders', {
        count: current?.paid_orders ?? 0,
      }),
      icon: TrendingUp,
      sparkline: trend.map((point) => point.revenue),
      iconTone: 'chart-2' as const,
    },
    {
      key: 'balance',
      title: t('Outstanding balance'),
      value: formatQuota(current?.outstanding_quota ?? 0),
      hint: t('Quota consumed: {{value}}', {
        value: formatQuota(current?.quota_consumed ?? 0),
      }),
      icon: Wallet,
      sparkline: trend.map((point) => point.quota),
      iconTone: 'chart-3' as const,
    },
  ]

  return (
    <div className='space-y-3'>
      <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
        {cards.map((card) => (
          <StatCard
            key={card.key}
            label={card.title}
            value={card.value}
            delta={card.delta}
            hint={card.hint}
            icon={card.icon}
            iconTone={card.iconTone}
            sparkline={card.sparkline}
            loading={loading}
            error={error}
          />
        ))}
      </div>

      <div className='grid gap-3 xl:grid-cols-2'>
        <PanelWrapper
          title={t('User growth')}
          description={t('New, active, and paying users per day')}
          loading={loading}
          empty={!loading && trend.length === 0}
          height='h-72'
        >
          <div className='h-72'>
            <DashboardSeriesChartView chart={growthChart} variant='area' />
          </div>
        </PanelWrapper>
        <PanelWrapper
          title={t('Revenue')}
          description={t('Successful top-ups and subscription orders per day')}
          loading={loading}
          empty={!loading && trend.length === 0}
          height='h-72'
        >
          <div className='h-72'>
            <DashboardSeriesChartView chart={revenueChart} variant='bar' />
          </div>
        </PanelWrapper>
      </div>

      <div className='grid gap-3 xl:grid-cols-2'>
        <FunnelPanel
          stages={funnelQuery.data ?? []}
          loading={funnelQuery.isLoading}
          error={funnelQuery.isError && !funnelQuery.data}
          onRetry={() => void funnelQuery.refetch()}
        />
        <RetentionPanel
          cohorts={retentionQuery.data ?? []}
          loading={retentionQuery.isLoading}
          error={retentionQuery.isError && !retentionQuery.data}
          onRetry={() => void retentionQuery.refetch()}
        />
      </div>
    </div>
  )
}
