import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SideDrawerSection } from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatNumber, formatTimestamp } from '@/lib/format'

import { getAdminUserRequestSummary } from '../../api'

function formatLatency(ms: number): string {
  if (!ms) return '—'
  if (ms < 1000) return `${ms} ms`
  return `${Number((ms / 1000).toFixed(1))} s`
}

function Metric(props: { label: string; value: string }) {
  return (
    <div className='min-w-0'>
      <p className='text-muted-foreground truncate text-xs'>{props.label}</p>
      <p className='text-sm font-semibold tabular-nums'>{props.value}</p>
    </div>
  )
}

export function UserRequestsSection(props: {
  userId: number
  username?: string
}) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['user-ops', 'requests-summary', props.userId],
    queryFn: () => getAdminUserRequestSummary(props.userId, 24),
    select: (res) => (res.success ? res.data : undefined),
  })
  const data = query.data
  const errors = data?.errors ?? []
  const failures = data?.recent_failures ?? []

  return (
    <SideDrawerSection>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-sm font-medium'>{t('Requests (24h)')}</h3>
        {props.username && data && (
          <Button
            size='xs'
            variant='outline'
            render={
              <Link
                to='/admin/usage-logs/$section'
                params={{ section: 'common' }}
                search={{
                  username: props.username,
                  startTime: data.from * 1000,
                }}
              />
            }
          >
            {t('View all requests')}
          </Button>
        )}
      </div>

      {query.isLoading && <Skeleton className='h-24 w-full' />}
      {!query.isLoading && !data && (
        <p className='text-muted-foreground text-xs'>
          {t('No data available')}
        </p>
      )}

      {data && (
        <>
          <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
            <Metric label={t('Requests')} value={formatNumber(data.requests)} />
            <Metric
              label={t('Success rate')}
              value={
                data.success_rate == null
                  ? '—'
                  : `${Number(data.success_rate.toFixed(2))}%`
              }
            />
            <Metric
              label={t('Avg latency')}
              value={formatLatency(data.avg_use_time_ms)}
            />
            <Metric
              label={t('p95 latency')}
              value={formatLatency(data.p95_use_time_ms)}
            />
          </div>

          <div className='space-y-1.5'>
            <h4 className='text-muted-foreground text-xs font-medium'>
              {t('Errors by code')}
            </h4>
            {errors.length === 0 && (
              <p className='text-muted-foreground text-xs'>
                {t('No errors in this window')}
              </p>
            )}
            {errors.map((code) => (
              <div
                key={`${code.status_code}:${code.error_code}`}
                className='flex items-center justify-between gap-2 text-xs'
              >
                <span className='flex min-w-0 items-center gap-2'>
                  <Badge variant={code.excluded ? 'secondary' : 'destructive'}>
                    {code.status_code || '—'}
                  </Badge>
                  <span className='truncate font-mono'>
                    {code.error_code || t('Unknown')}
                  </span>
                </span>
                <span className='shrink-0 font-medium tabular-nums'>
                  {formatNumber(code.count)}
                </span>
              </div>
            ))}
          </div>

          <div className='space-y-1.5'>
            <h4 className='text-muted-foreground text-xs font-medium'>
              {t('Recent failures')}
            </h4>
            {failures.length === 0 && (
              <p className='text-muted-foreground text-xs'>
                {t('No errors in this window')}
              </p>
            )}
            <ul className='divide-border divide-y'>
              {failures.map((failure) => (
                <li key={failure.id}>
                  <Link
                    to='/admin/usage-logs/$section'
                    params={{ section: 'common' }}
                    search={{
                      requestId: failure.request_id,
                      startTime: (failure.created_at - 3600) * 1000,
                    }}
                    className='hover:bg-muted/40 -mx-2 flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-xs'
                  >
                    <span className='flex items-center gap-2'>
                      <Badge variant='destructive'>
                        {failure.status_code || '—'}
                      </Badge>
                      <span className='min-w-0 flex-1 truncate font-mono'>
                        {failure.model_name || '—'}
                      </span>
                      <span className='text-muted-foreground shrink-0 tabular-nums'>
                        {formatTimestamp(failure.created_at)}
                      </span>
                    </span>
                    <span className='text-muted-foreground truncate'>
                      {failure.error_code ? `${failure.error_code} · ` : ''}
                      {failure.content}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </SideDrawerSection>
  )
}
