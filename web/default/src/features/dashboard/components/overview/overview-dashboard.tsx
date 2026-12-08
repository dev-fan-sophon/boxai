import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  ArrowRight,
  CheckCircle2,
  CircleGauge,
  CreditCard,
  KeyRound,
  Play,
  RadioTower,
  type IconComponent,
} from '@/components/icons'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { AdminMcpInstallCard } from '@/features/admin-mcp/install-card'
import { getApiKeys } from '@/features/keys/api'
import { useStatus } from '@/hooks/use-status'
import { getUserModels } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  useAnnouncements,
  useApiInfo,
  useDashboardContentVisibility,
} from '../../hooks/use-status-data'
import { AnnouncementsPanel } from './announcements-panel'
import { ApiInfoPanel } from './api-info-panel'
import { SummaryCards } from './summary-cards'

type DashboardActionPath = '/keys' | '/billing' | '/playground'
type OverviewPanelKey = 'announcements' | 'api-info'

interface OverviewSignal {
  label: string
  value: string
  copyValue?: string
  icon: IconComponent
  loading?: boolean
}

interface GettingStartedStep {
  id: string
  title: string
  to: DashboardActionPath
  icon: IconComponent
  done: boolean
}

function OverviewToolbar(props: {
  signals: OverviewSignal[]
  online: boolean
  statusLoading: boolean
}) {
  const { t } = useTranslation()

  let statusLabel = t('No data')
  if (props.statusLoading) {
    statusLabel = t('Loading...')
  } else if (props.online) {
    statusLabel = t('All systems operational')
  }

  return (
    <section className='bg-card ring-border flex flex-col gap-3 rounded-2xl px-4 py-3 ring-1 sm:px-5 sm:py-3.5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              props.online ? 'bg-success' : 'bg-muted-foreground/45',
              props.online && 'motion-safe:animate-pulse'
            )}
            aria-hidden='true'
          />
          <span className='text-muted-foreground truncate text-xs font-medium sm:text-sm'>
            {statusLabel}
          </span>
        </div>

        <div className='flex flex-wrap items-center gap-1.5'>
          <Button size='sm' render={<Link to='/playground' />}>
            <Play data-icon='inline-start' />
            {t('Playground')}
          </Button>
          <Button variant='outline' size='sm' render={<Link to='/keys' />}>
            <KeyRound data-icon='inline-start' />
            {t('API Keys')}
          </Button>
        </div>
      </div>

      <div className='flex flex-wrap gap-2'>
        {props.signals.map((signal) => {
          const Icon = signal.icon
          return (
            <div
              key={signal.label}
              className='bg-muted/45 text-muted-foreground inline-flex max-w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs'
            >
              <Icon
                className='size-3.5 shrink-0 opacity-70'
                aria-hidden='true'
              />
              <span className='truncate font-medium'>{signal.label}</span>
              {signal.loading ? (
                <Skeleton className='h-3.5 w-10' />
              ) : (
                <span
                  className={cn(
                    'text-foreground truncate font-semibold tabular-nums',
                    signal.copyValue && 'font-mono font-medium'
                  )}
                  title={signal.copyValue ?? signal.value}
                >
                  {signal.value}
                </span>
              )}
              {signal.copyValue && !signal.loading && (
                <CopyButton
                  value={signal.copyValue}
                  size='sm'
                  className='size-5'
                />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function GettingStartedCard(props: { steps: GettingStartedStep[] }) {
  const { t } = useTranslation()
  const completedCount = props.steps.filter((step) => step.done).length
  const nextStepId = props.steps.find((step) => !step.done)?.id

  return (
    <section className='bg-card ring-border flex flex-col gap-3 rounded-2xl px-4 py-3.5 ring-1 sm:px-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-sm font-semibold'>{t('Getting started')}</h2>
        <Badge variant='secondary' className='tabular-nums'>
          {t('{{done}}/{{total}} completed', {
            done: completedCount,
            total: props.steps.length,
          })}
        </Badge>
      </div>

      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
        {props.steps.map((step, index) => {
          const StepIcon = step.done ? CheckCircle2 : step.icon
          const isCurrent = step.id === nextStepId
          let statusIconClass = 'bg-muted/60 text-muted-foreground'
          if (step.done) {
            statusIconClass = 'bg-success/15 text-success'
          } else if (isCurrent) {
            statusIconClass = 'bg-primary/12 text-primary'
          }

          return (
            <Link
              key={step.id}
              to={step.to}
              className={cn(
                'ring-border group hover:bg-muted/40 flex min-w-0 items-center gap-2.5 rounded-xl px-3 py-2.5 ring-1 transition-colors',
                step.done && 'opacity-70',
                isCurrent && 'bg-muted/30 ring-primary/35'
              )}
            >
              <span
                className={cn(
                  'inline-flex size-7 shrink-0 items-center justify-center rounded-lg',
                  statusIconClass
                )}
              >
                <StepIcon className='size-3.5' aria-hidden='true' />
              </span>
              <span className='min-w-0 flex-1'>
                <span className='text-muted-foreground text-3xs block font-medium'>
                  {t('Step {{number}}', { number: index + 1 })}
                </span>
                <span
                  className={cn(
                    'block truncate text-xs font-medium sm:text-sm',
                    step.done && 'line-through'
                  )}
                >
                  {step.title}
                </span>
              </span>
              {!step.done && (
                <ArrowRight className='text-muted-foreground size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5' />
              )}
            </Link>
          )
        })}
      </div>
    </section>
  )
}

export function OverviewDashboard() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const { status, loading: statusLoading } = useStatus()
  const { items: apiInfoItems, loading: apiInfoLoading } = useApiInfo()
  const { items: announcementItems } = useAnnouncements()
  const { apiInfo: showApiInfoPanel, announcements: showAnnouncementsPanel } =
    useDashboardContentVisibility()

  const apiKeysQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'api-keys'],
    queryFn: async () => {
      const result = await getApiKeys({ p: 1, size: 10 })
      return result.success ? result.data : undefined
    },
    staleTime: 60 * 1000,
  })

  const modelsQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'user-models'],
    queryFn: async () => {
      const result = await getUserModels()
      return result.success ? (result.data ?? []) : null
    },
    staleTime: 5 * 60 * 1000,
  })

  const apiKeys = apiKeysQuery.data?.items ?? []
  const preferredKey =
    apiKeys.find((item) => item.status === 1) ?? apiKeys[0] ?? null
  const requestCount = Number(user?.request_count ?? 0)
  const remainQuota = Number(user?.quota ?? 0)
  const usedQuota = Number(user?.used_quota ?? 0)
  const fallbackEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/v1`
      : 'https://you-box.com/v1'
  const primaryEndpoint = apiInfoItems[0]?.url?.trim() || fallbackEndpoint

  const signals: OverviewSignal[] = [
    {
      label: t('API Keys'),
      value:
        apiKeysQuery.data?.total === undefined
          ? t('No data')
          : formatNumber(apiKeysQuery.data.total),
      icon: KeyRound,
      loading: apiKeysQuery.isLoading,
    },
    {
      label: t('Available Models'),
      value:
        modelsQuery.data === null || modelsQuery.data === undefined
          ? t('No data')
          : formatNumber(modelsQuery.data.length),
      icon: CircleGauge,
      loading: modelsQuery.isLoading,
    },
    {
      label: t('Endpoint'),
      value: primaryEndpoint,
      copyValue: primaryEndpoint,
      icon: RadioTower,
      loading: apiInfoLoading,
    },
  ]

  const gettingStartedSteps: GettingStartedStep[] =
    apiKeysQuery.data && user
      ? [
          {
            id: 'create-key',
            title: t('Create API Key'),
            to: '/keys',
            icon: KeyRound,
            done: Boolean(preferredKey),
          },
          {
            id: 'add-credits',
            title: t('Add credits'),
            to: '/billing',
            icon: CreditCard,
            done: remainQuota > 0 || usedQuota > 0,
          },
          {
            id: 'send-request',
            title: t('Send a request'),
            to: '/playground',
            icon: Play,
            done: requestCount > 0,
          },
        ]
      : []
  const showGettingStarted = gettingStartedSteps.some((step) => !step.done)

  const panelKeys: OverviewPanelKey[] = []
  if (showAnnouncementsPanel && announcementItems.length > 0) {
    panelKeys.push('announcements')
  }
  if (showApiInfoPanel && apiInfoItems.length > 0) {
    panelKeys.push('api-info')
  }
  const visiblePanels = panelKeys.slice(0, 2)
  const isAdmin = Boolean(user && user.role >= ROLE.ADMIN)

  return (
    <div className='flex flex-col gap-3 sm:gap-4'>
      <CardStaggerContainer>
        <CardStaggerItem>
          <OverviewToolbar
            signals={signals}
            online={Boolean(status)}
            statusLoading={statusLoading}
          />
        </CardStaggerItem>
      </CardStaggerContainer>

      {isAdmin && (
        <CardStaggerContainer>
          <CardStaggerItem>
            <AdminMcpInstallCard compact />
          </CardStaggerItem>
        </CardStaggerContainer>
      )}

      {showGettingStarted && (
        <CardStaggerContainer>
          <CardStaggerItem>
            <GettingStartedCard steps={gettingStartedSteps} />
          </CardStaggerItem>
        </CardStaggerContainer>
      )}

      <SummaryCards />

      {visiblePanels.length > 0 && (
        <CardStaggerContainer
          className={cn(
            'grid grid-cols-1 gap-3 sm:gap-4',
            visiblePanels.length > 1 && 'lg:grid-cols-2'
          )}
        >
          {visiblePanels.map((panel) => {
            if (panel === 'announcements') {
              return (
                <CardStaggerItem key={panel} className='min-w-0'>
                  <AnnouncementsPanel />
                </CardStaggerItem>
              )
            }
            return (
              <CardStaggerItem key={panel} className='min-w-0'>
                <ApiInfoPanel />
              </CardStaggerItem>
            )
          })}
        </CardStaggerContainer>
      )}
    </div>
  )
}
