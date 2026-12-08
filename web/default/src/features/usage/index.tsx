import { useNavigate } from '@tanstack/react-router'
import { Suspense, lazy, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import type { NavGroup } from '@/components/layout/types'
import { FadeIn } from '@/components/page-enter'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DashboardScopeProvider } from '@/features/dashboard/components/dashboard-scope'
import { ModelsChartPreferences } from '@/features/dashboard/components/models/models-chart-preferences'
import { ModelsFilter } from '@/features/dashboard/components/models/models-filter-dialog'
import { DEFAULT_TIME_GRANULARITY } from '@/features/dashboard/constants'
import {
  buildDefaultDashboardFilters,
  getSavedChartPreferences,
  saveChartPreferences,
} from '@/features/dashboard/lib'
import type {
  DashboardChartPreferences,
  DashboardFilters,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { UsageLogsPanel } from '@/features/usage-logs'
import type { UsageLogsSearch } from '@/features/usage-logs/components/usage-logs-provider'
import {
  useIsSidebarModuleVisible,
  useSidebarConfig,
} from '@/hooks/use-sidebar-config'
import { cn } from '@/lib/utils'

export type UsageHubTab = 'overview' | 'logs' | 'tasks'

type TaskLogView = 'task' | 'drawing'

const LOG_STAT_CARD_FALLBACK_KEYS = [
  'count',
  'quota',
  'tokens',
  'average-rpm',
  'average-tpm',
] as const

const LazyLogStatCards = lazy(() =>
  import('@/features/dashboard/components/models/log-stat-cards').then((m) => ({
    default: m.LogStatCards,
  }))
)

const LazyModelCharts = lazy(() =>
  import('@/features/dashboard/components/models/model-charts').then((m) => ({
    default: m.ModelCharts,
  }))
)

const LazyConsumptionDistributionChart = lazy(() =>
  import('@/features/dashboard/components/models/consumption-distribution-chart').then(
    (m) => ({
      default: m.ConsumptionDistributionChart,
    })
  )
)

function LogStatCardsFallback() {
  return (
    <div className='bg-border ring-border grid grid-cols-2 gap-px overflow-hidden rounded-xl ring-1 sm:grid-cols-3 lg:grid-cols-5'>
      {LOG_STAT_CARD_FALLBACK_KEYS.map((key, index) => (
        <div
          key={key}
          className={cn(
            'bg-card px-3 py-3 sm:px-5 sm:py-4',
            index === LOG_STAT_CARD_FALLBACK_KEYS.length - 1 &&
              'col-span-2 sm:col-span-1'
          )}
        >
          <div className='flex items-center gap-2'>
            <Skeleton className='size-5 rounded-md sm:size-7' />
            <Skeleton className='h-4 w-16' />
          </div>
          <Skeleton className='mt-2 h-7 w-16 sm:h-8 sm:w-20' />
        </div>
      ))}
    </div>
  )
}

function ModelChartsFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex items-center justify-between border-b px-4 py-3 sm:px-5'>
        <Skeleton className='h-5 w-32' />
        <Skeleton className='h-8 w-72' />
      </div>
      <div className='h-96 p-2'>
        <Skeleton className='h-full w-full' />
      </div>
    </div>
  )
}

export function UsageHub(props: {
  tab: UsageHubTab
  searchParams: UsageLogsSearch
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const showLogsTab = useIsSidebarModuleVisible('/usage/logs')

  const taskNavGroups = useMemo<NavGroup[]>(
    () => [
      {
        title: 'Task Logs',
        items: [
          { title: 'Task Logs', url: '/usage-logs/task' },
          { title: 'Drawing Logs', url: '/usage-logs/drawing' },
        ],
      },
    ],
    []
  )
  const filteredTaskGroups = useSidebarConfig(taskNavGroups)
  const visibleTaskViews = useMemo<TaskLogView[]>(
    () =>
      (filteredTaskGroups[0]?.items ?? [])
        .map((item) => {
          if (!('url' in item) || typeof item.url !== 'string') return null
          const segment = item.url.split('/').pop()
          return segment === 'task' || segment === 'drawing' ? segment : null
        })
        .filter((v): v is TaskLogView => v !== null),
    [filteredTaskGroups]
  )

  const [modelData, setModelData] = useState<QuotaDataItem[]>([])
  const [dataLoading, setDataLoading] = useState(false)
  const [chartPreferences, setChartPreferences] =
    useState<DashboardChartPreferences>(() => getSavedChartPreferences())
  const [modelFilters, setModelFilters] = useState<DashboardFilters>(() =>
    buildDefaultDashboardFilters(getSavedChartPreferences())
  )

  const handleFilterChange = useCallback((filters: DashboardFilters) => {
    setModelFilters(filters)
  }, [])

  const handleResetFilters = useCallback(() => {
    setModelFilters(buildDefaultDashboardFilters(chartPreferences))
  }, [chartPreferences])

  const handleDataUpdate = useCallback(
    (data: QuotaDataItem[], loading: boolean) => {
      setModelData(data)
      setDataLoading(loading)
    },
    []
  )

  const handleChartPreferencesChange = useCallback(
    (preferences: DashboardChartPreferences) => {
      setChartPreferences(preferences)
      setModelFilters(buildDefaultDashboardFilters(preferences))
      saveChartPreferences(preferences)
    },
    []
  )

  const tabs = useMemo(() => {
    const items: Array<{ value: UsageHubTab; label: string }> = [
      { value: 'overview', label: t('Overview') },
    ]
    if (showLogsTab || props.tab === 'logs') {
      items.push({ value: 'logs', label: t('Request Logs') })
    }
    if (visibleTaskViews.length > 0 || props.tab === 'tasks') {
      items.push({ value: 'tasks', label: t('Async Tasks') })
    }
    return items
  }, [props.tab, showLogsTab, t, visibleTaskViews.length])

  let activeTaskView: TaskLogView = 'task'
  if (
    props.searchParams.taskView &&
    visibleTaskViews.includes(props.searchParams.taskView)
  ) {
    activeTaskView = props.searchParams.taskView
  } else if (visibleTaskViews.length > 0) {
    activeTaskView = visibleTaskViews[0]
  }

  const handleTabChange = (nextTab: string) => {
    if (nextTab !== 'overview' && nextTab !== 'logs' && nextTab !== 'tasks') {
      return
    }
    void navigate({
      to: '/usage/$tab',
      params: { tab: nextTab },
      search:
        nextTab === 'overview'
          ? {}
          : {
              ...props.searchParams,
              page: 1,
              type: nextTab === 'logs' ? props.searchParams.type : undefined,
              taskView: nextTab === 'tasks' ? activeTaskView : undefined,
            },
    })
  }

  const handleTaskViewChange = (nextView: TaskLogView) => {
    void navigate({
      to: '/usage/$tab',
      params: { tab: 'tasks' },
      search: {
        ...props.searchParams,
        taskView: nextView,
        page: 1,
        type: undefined,
      },
    })
  }

  return (
    <SectionPageLayout fixedContent={props.tab !== 'overview'}>
      <SectionPageLayout.Title>{t('Usage')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div
          className={cn(
            'flex flex-col gap-3 sm:gap-4',
            props.tab !== 'overview' && 'h-full min-h-0'
          )}
        >
          <div className='flex shrink-0 flex-wrap items-center justify-between gap-2'>
            <Tabs
              value={props.tab}
              onValueChange={handleTabChange}
              className='-mx-1 max-w-full min-w-0 overflow-x-auto px-1'
            >
              <TabsList className='w-max justify-start'>
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            {props.tab === 'overview' && (
              <div className='ml-auto flex shrink-0 flex-wrap items-center gap-2'>
                <ModelsChartPreferences
                  preferences={chartPreferences}
                  onPreferencesChange={handleChartPreferencesChange}
                />
                <ModelsFilter
                  preferences={chartPreferences}
                  currentFilters={modelFilters}
                  onFilterChange={handleFilterChange}
                  onReset={handleResetFilters}
                />
              </div>
            )}

            {props.tab === 'tasks' && visibleTaskViews.length > 1 && (
              <SegmentedControl<TaskLogView>
                size='sm'
                aria-label={t('Task log type')}
                value={activeTaskView}
                onValueChange={handleTaskViewChange}
                options={visibleTaskViews.map((view) => ({
                  value: view,
                  label: view === 'task' ? t('Task Logs') : t('Drawing Logs'),
                }))}
              />
            )}
          </div>

          {props.tab === 'overview' && (
            <DashboardScopeProvider scope='self'>
              <FadeIn>
                <Suspense fallback={<LogStatCardsFallback />}>
                  <LazyLogStatCards
                    filters={modelFilters}
                    onDataUpdate={handleDataUpdate}
                  />
                </Suspense>
              </FadeIn>
              <FadeIn delay={0.08}>
                <Suspense fallback={<ModelChartsFallback />}>
                  <LazyConsumptionDistributionChart
                    data={modelData}
                    loading={dataLoading}
                    defaultChartType={
                      chartPreferences.consumptionDistributionChart
                    }
                    timeGranularity={
                      modelFilters.time_granularity || DEFAULT_TIME_GRANULARITY
                    }
                  />
                </Suspense>
              </FadeIn>
              <FadeIn delay={0.14}>
                <Suspense fallback={<ModelChartsFallback />}>
                  <LazyModelCharts
                    data={modelData}
                    loading={dataLoading}
                    defaultChartTab={chartPreferences.modelAnalyticsChart}
                    timeGranularity={
                      modelFilters.time_granularity || DEFAULT_TIME_GRANULARITY
                    }
                  />
                </Suspense>
              </FadeIn>
            </DashboardScopeProvider>
          )}

          {props.tab === 'logs' && (
            <div className='flex min-h-0 flex-1 flex-col'>
              <UsageLogsPanel
                mode='self'
                section='common'
                searchParams={props.searchParams}
              />
            </div>
          )}

          {props.tab === 'tasks' && (
            <div className='flex min-h-0 flex-1 flex-col'>
              <UsageLogsPanel
                mode='self'
                section={activeTaskView}
                searchParams={props.searchParams}
              />
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
