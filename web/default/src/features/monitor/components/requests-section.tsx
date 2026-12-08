import { useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { ChevronDown, ChevronRight } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { PolicyDecisionRecord } from '@/features/system-settings/request-policies/decision-record'
import { toIntlLocale } from '@/i18n/languages'

import { getMonitorAttempts } from '../api'
import { attemptsToPolicyEvents, formatMs } from '../lib/monitor'
import type { MonitorAttemptChain } from '../types'

const PAGE_SIZE = 20

type Filters = {
  request_id: string
  model: string
  channel_id: string
  status: string
}

const EMPTY_FILTERS: Filters = {
  request_id: '',
  model: '',
  channel_id: '',
  status: '',
}

export function RequestsSection(props: { requestId?: string }) {
  const { t } = useTranslation()
  const initial = { ...EMPTY_FILTERS, request_id: props.requestId ?? '' }
  const [draft, setDraft] = useState<Filters>(initial)
  const [filters, setFilters] = useState<Filters>(initial)
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['monitor', 'attempts', filters, page],
    queryFn: () =>
      getMonitorAttempts({
        p: page,
        page_size: PAGE_SIZE,
        request_id: filters.request_id || undefined,
        model: filters.model || undefined,
        channel_id: filters.channel_id || undefined,
        status: filters.status || undefined,
      }),
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className='flex flex-col gap-4'>
      <form
        className='grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5'
        onSubmit={(event) => {
          event.preventDefault()
          setPage(1)
          setFilters(draft)
        }}
      >
        <Input
          aria-label={t('Request ID')}
          placeholder={t('Request ID')}
          value={draft.request_id}
          onChange={(e) => setDraft({ ...draft, request_id: e.target.value })}
        />
        <Input
          aria-label={t('Model')}
          placeholder={t('Model')}
          value={draft.model}
          onChange={(e) => setDraft({ ...draft, model: e.target.value })}
        />
        <Input
          aria-label={t('Channel ID')}
          placeholder={t('Channel ID')}
          inputMode='numeric'
          value={draft.channel_id}
          onChange={(e) => setDraft({ ...draft, channel_id: e.target.value })}
        />
        <NativeSelect
          aria-label={t('Status')}
          className='w-full'
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
        >
          <option value=''>{t('All statuses')}</option>
          <option value='success'>{t('Succeeded')}</option>
          <option value='failed'>{t('Failed')}</option>
          <option value='excluded'>
            {t('Excluded (client error / cancelled)')}
          </option>
        </NativeSelect>
        <Button type='submit'>{t('Search')}</Button>
      </form>

      {query.isError && (
        <ErrorState
          className='min-h-[160px] border border-dashed'
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isLoading && <Skeleton className='h-48 w-full rounded-2xl' />}

      {query.data && (
        <section className='bg-card ring-border overflow-hidden rounded-2xl ring-1'>
          {items.length === 0 ? (
            <p className='text-muted-foreground px-5 py-6 text-sm'>
              {t('No requests match these filters')}
            </p>
          ) : (
            <ul className='divide-border divide-y'>
              {items.map((chain) => (
                <Fragment key={chain.request_id}>
                  <ChainRow
                    chain={chain}
                    open={expanded === chain.request_id}
                    onToggle={() =>
                      setExpanded(
                        expanded === chain.request_id ? null : chain.request_id
                      )
                    }
                  />
                </Fragment>
              ))}
            </ul>
          )}
          <div className='border-border/60 flex items-center justify-between gap-2 border-t px-5 py-3 text-xs'>
            <span className='text-muted-foreground'>
              {t('{{total}} requests', { total })}
            </span>
            <div className='flex items-center gap-2'>
              <Button
                variant='outline'
                size='sm'
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t('Previous')}
              </Button>
              <span className='tabular-nums'>
                {page} / {pages}
              </span>
              <Button
                variant='outline'
                size='sm'
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t('Next')}
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

function chainBadge(chain: MonitorAttemptChain) {
  if (chain.success) return { variant: 'success' as const, label: 'Succeeded' }
  if (chain.error_class === 'client_4xx' || chain.error_class === 'cancelled') {
    return { variant: 'secondary' as const, label: 'Excluded' }
  }
  return { variant: 'destructive' as const, label: 'Failed' }
}

function ChainRow(props: {
  chain: MonitorAttemptChain
  open: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation()
  const chain = props.chain
  const badge = chainBadge(chain)
  const time = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    {
      dateStyle: 'short',
      timeStyle: 'medium',
    }
  ).format(new Date(chain.created_at * 1000))
  const Chevron = props.open ? ChevronDown : ChevronRight

  return (
    <li>
      <button
        type='button'
        aria-expanded={props.open}
        onClick={props.onToggle}
        className='hover:bg-muted/40 flex w-full flex-col gap-1 px-5 py-3 text-left sm:flex-row sm:items-center sm:gap-4'
      >
        <div className='flex shrink-0 items-center gap-2'>
          <Chevron className='size-4' aria-hidden='true' />
          <Badge variant={badge.variant}>{t(badge.label)}</Badge>
          {chain.attempts.length > 1 && (
            <Badge variant='outline'>
              {t('{{count}} attempts', { count: chain.attempts.length })}
            </Badge>
          )}
        </div>
        <span className='min-w-0 flex-1 truncate font-mono text-xs'>
          {chain.model_name}
        </span>
        <span className='text-muted-foreground min-w-0 truncate font-mono text-xs'>
          {chain.request_id}
        </span>
        <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
          {formatMs(chain.latency_ms)}
          {chain.status_code ? ` · HTTP ${chain.status_code}` : ''} · {time}
        </span>
      </button>
      {props.open && (
        <div className='border-border/60 border-t px-5 py-4'>
          <PolicyDecisionRecord
            events={attemptsToPolicyEvents(chain.attempts)}
          />
        </div>
      )}
    </li>
  )
}
