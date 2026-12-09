import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { formatNumber } from '@/lib/format'

import { getMonitorErrors } from '../api'
import { formatPercent } from '../lib/monitor'
import type { MonitorErrorGroup, MonitorErrorHours } from '../types'

type UsageLogSearch = {
  type: string[]
  startTime: number
  model?: string
  channel?: string
  username?: string
}

function ShareBar(props: { share: number }) {
  return (
    <div className='flex items-center gap-2'>
      <div className='bg-muted h-1.5 w-24 overflow-hidden rounded-full'>
        <div
          className='bg-destructive h-full rounded-full'
          style={{ width: `${Math.min(Math.max(props.share, 0), 1) * 100}%` }}
        />
      </div>
      <span className='text-muted-foreground w-12 text-right text-xs tabular-nums'>
        {formatPercent(props.share * 100, 1)}
      </span>
    </div>
  )
}

function ErrorRowLink(props: {
  search: UsageLogSearch
  label: ReactNode
  failures: number
  share: number
}) {
  return (
    <li>
      <Link
        to='/admin/usage-logs/$section'
        params={{ section: 'common' }}
        search={props.search}
        className='hover:bg-muted/40 flex items-center gap-3 px-5 py-2 text-xs'
      >
        <span className='min-w-0 flex-1 truncate'>{props.label}</span>
        <span className='shrink-0 font-medium tabular-nums'>
          {formatNumber(props.failures)}
        </span>
        <ShareBar share={props.share} />
      </Link>
    </li>
  )
}

function GroupTable(props: {
  title: string
  rows: MonitorErrorGroup[]
  rowKey: (row: MonitorErrorGroup) => string
  label: (row: MonitorErrorGroup) => ReactNode
  search: (row: MonitorErrorGroup) => UsageLogSearch
}) {
  const { t } = useTranslation()
  return (
    <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
      <h4 className='border-b px-5 py-3 text-sm font-semibold'>
        {props.title}
      </h4>
      {props.rows.length === 0 ? (
        <p className='text-muted-foreground px-5 py-6 text-sm'>
          {t('No errors in this window')}
        </p>
      ) : (
        <ul className='divide-border divide-y'>
          {props.rows.map((row) => (
            <ErrorRowLink
              key={props.rowKey(row)}
              search={props.search(row)}
              label={props.label(row)}
              failures={row.failures}
              share={row.share}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

export function ErrorsSection(props: { hours: MonitorErrorHours }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['monitor', 'errors', props.hours],
    queryFn: () => getMonitorErrors(props.hours),
    refetchInterval: 60_000,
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
  if (!data) return <Skeleton className='h-64 w-full rounded-2xl' />

  const errorSearch = {
    type: ['5'],
    startTime: data.from * 1000,
  }
  const failureRate = data.requests > 0 ? data.failures / data.requests : null
  const codes = data.error_codes ?? []

  return (
    <div className='flex flex-col gap-4'>
      <section className='bg-card ring-border grid grid-cols-2 gap-4 rounded-2xl px-5 py-4 ring-1 sm:grid-cols-4'>
        <SummaryMetric
          label={t('Requests')}
          value={formatNumber(data.requests)}
        />
        <SummaryMetric
          label={t('Failures')}
          value={formatNumber(data.failures)}
        />
        <SummaryMetric
          label={t('Failure rate')}
          value={
            failureRate == null ? '—' : formatPercent(failureRate * 100, 2)
          }
        />
        <SummaryMetric
          label={t('Excluded (client error / cancelled)')}
          value={formatNumber(data.excluded)}
        />
      </section>
      {data.errors_scanned < data.failures && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Error codes are counted from the newest {{count}} failures in this window.',
            { count: data.errors_scanned }
          )}
        </p>
      )}

      <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
        <h4 className='border-b px-5 py-3 text-sm font-semibold'>
          {t('Error codes')}
        </h4>
        {codes.length === 0 ? (
          <p className='text-muted-foreground px-5 py-6 text-sm'>
            {t('No errors in this window')}
          </p>
        ) : (
          <ul className='divide-border divide-y'>
            {codes.map((code) => (
              <ErrorRowLink
                key={`${code.status_code}:${code.error_code}`}
                search={errorSearch}
                failures={code.count}
                share={code.share}
                label={
                  <span className='flex min-w-0 items-center gap-2'>
                    <Badge
                      variant={code.excluded ? 'secondary' : 'destructive'}
                    >
                      {code.status_code || '—'}
                    </Badge>
                    <span className='truncate font-mono'>
                      {code.error_code || t('Unknown')}
                    </span>
                    {code.excluded && (
                      <span className='text-muted-foreground shrink-0'>
                        {t('Excluded')}
                      </span>
                    )}
                  </span>
                }
              />
            ))}
          </ul>
        )}
      </section>

      <div className='grid gap-4 lg:grid-cols-3'>
        <GroupTable
          title={t('Models')}
          rows={data.models ?? []}
          rowKey={(row) => row.model_name ?? ''}
          label={(row) => (
            <span className='font-mono'>{row.model_name || '—'}</span>
          )}
          search={(row) => ({ ...errorSearch, model: row.model_name })}
        />
        <GroupTable
          title={t('Channels')}
          rows={data.channels ?? []}
          rowKey={(row) => String(row.channel_id ?? 0)}
          label={(row) =>
            `#${row.channel_id ?? 0} ${row.channel_name ?? ''}`.trim()
          }
          search={(row) => ({
            ...errorSearch,
            channel: String(row.channel_id ?? ''),
          })}
        />
        <GroupTable
          title={t('Top affected users')}
          rows={data.users ?? []}
          rowKey={(row) => String(row.user_id ?? 0)}
          label={(row) => `${row.username || '—'} #${row.user_id ?? 0}`}
          search={(row) => ({ ...errorSearch, username: row.username })}
        />
      </div>
    </div>
  )
}

function SummaryMetric(props: { label: string; value: string }) {
  return (
    <div className='min-w-0'>
      <p className='text-muted-foreground truncate text-xs'>{props.label}</p>
      <p className='text-lg font-semibold tabular-nums'>{props.value}</p>
    </div>
  )
}
