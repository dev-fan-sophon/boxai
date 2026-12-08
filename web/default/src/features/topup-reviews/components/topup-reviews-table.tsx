import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type {
  ColumnDef,
  ColumnFiltersState,
  PaginationState,
} from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ListChecks } from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { getTopUpReviews, isApiSuccess } from '@/features/billing/api'
import { DiscountSummary } from '@/features/billing/components/discount-summary'
import type {
  TopUpReview,
  TopUpSubmissionStatus,
} from '@/features/billing/types'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { formatDateTimeObject } from '@/lib/time'

const DEFAULT_PAGINATION: PaginationState = { pageIndex: 0, pageSize: 20 }

function getStatusVariant(value: TopUpSubmissionStatus) {
  if (value === 'approved') return 'success' as const
  if (value === 'rejected') return 'danger' as const
  return 'warning' as const
}

function getStatusLabel(value: TopUpSubmissionStatus) {
  if (value === 'approved') return 'Approved'
  if (value === 'rejected') return 'Rejected'
  return 'Submitted'
}

function formatReviewMoney(item: TopUpReview, amount: number): string {
  return new Intl.NumberFormat(getCurrentIntlLocale(), {
    style: 'currency',
    currency: item.currency || 'VND',
  }).format(amount)
}

type TopUpReviewsTableProps = {
  /** Keyword search, lifted so the orders tab can jump to one order. */
  search: string
  onSearchChange: (value: string) => void
  acting: boolean
  onApprove: (item: TopUpReview) => void
  onReject: (item: TopUpReview) => void
}

export function TopUpReviewsTable(props: TopUpReviewsTableProps) {
  const { t } = useTranslation()
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([
    { id: 'status', value: ['submitted'] },
  ])
  const [pagination, setPagination] =
    useState<PaginationState>(DEFAULT_PAGINATION)

  const statusFilter =
    (columnFilters.find((filter) => filter.id === 'status')?.value as
      | string[]
      | undefined) ?? []
  const status = statusFilter[0] ?? ''

  const query = useQuery({
    queryKey: [
      'admin',
      'topup-reviews',
      status,
      props.search,
      pagination.pageIndex + 1,
      pagination.pageSize,
    ],
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: async () => {
      const response = await getTopUpReviews({
        status,
        keyword: props.search,
        page: pagination.pageIndex + 1,
        page_size: pagination.pageSize,
      })
      if (!isApiSuccess(response)) {
        throw new Error(response.message || t('Failed to load top-up reviews'))
      }
      return {
        items: response.data?.items || [],
        total: response.data?.total || 0,
      }
    },
  })

  const columns: ColumnDef<TopUpReview>[] = [
    {
      id: 'user',
      header: t('User'),
      meta: { mobileTitle: true },
      cell: ({ row }) => (
        <div className='min-w-40'>
          <p className='font-medium'>{row.original.username}</p>
          <code className='text-muted-foreground text-xs break-all'>
            {row.original.trade_no}
          </code>
        </div>
      ),
    },
    {
      id: 'amount',
      header: t('Amount'),
      cell: ({ row }) => (
        <span className='whitespace-nowrap tabular-nums'>
          {formatReviewMoney(
            row.original,
            row.original.paid_amount || row.original.money
          )}
        </span>
      ),
    },
    {
      id: 'submitted_at',
      header: t('Submitted at'),
      cell: ({ row }) => (
        <span className='whitespace-nowrap tabular-nums'>
          {formatDateTimeObject(new Date(row.original.submitted_at * 1000))}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row }) => (
        <StatusBadge
          label={t(getStatusLabel(row.original.status))}
          variant={getStatusVariant(row.original.status)}
          copyable={false}
        />
      ),
    },
    {
      id: 'details',
      header: t('Details'),
      cell: ({ row }) => {
        const item = row.original
        return (
          <details className='min-w-32 open:min-w-72'>
            <summary className='cursor-pointer font-medium'>
              {t('Details')}
            </summary>
            <div className='space-y-3 py-3'>
              <dl className='grid grid-cols-1 gap-2 text-sm sm:grid-cols-2'>
                <div>
                  <dt className='text-muted-foreground'>{t('Target')}</dt>
                  <dd>
                    {item.order_type === 'subscription'
                      ? item.plan_title || `#${item.plan_id}`
                      : t('Wallet balance')}
                  </dd>
                </div>
                <div>
                  <dt className='text-muted-foreground'>{t('Amount')}</dt>
                  <dd>{formatReviewMoney(item, item.money)}</dd>
                </div>
                <div>
                  <dt className='text-muted-foreground'>
                    {t('Bank transaction number')}
                  </dt>
                  <dd className='break-all'>
                    {item.bank_transaction_no || '—'}
                  </dd>
                </div>
                <div>
                  <dt className='text-muted-foreground'>{t('Submitted at')}</dt>
                  <dd>
                    {formatDateTimeObject(new Date(item.submitted_at * 1000))}
                  </dd>
                </div>
              </dl>
              {item.order_type === 'balance' && (
                <DiscountSummary
                  snapshot={item}
                  paid={item.paid_amount || item.money}
                />
              )}
              {item.note ? (
                <p className='bg-muted rounded-md p-2 text-sm'>
                  <span className='font-medium'>{t('Note')}: </span>
                  {item.note}
                </p>
              ) : null}
              {item.proof_url ? (
                <a
                  href={item.proof_url}
                  target='_blank'
                  rel='noreferrer'
                  className='block'
                >
                  <img
                    src={item.proof_url}
                    alt={t('Payment proof')}
                    className='max-h-52 w-full rounded-md border object-contain'
                    loading='lazy'
                  />
                </a>
              ) : null}
              {item.status !== 'submitted' && item.review_note ? (
                <p className='text-muted-foreground text-sm'>
                  {t('Review note')}: {item.review_note}
                </p>
              ) : null}
            </div>
          </details>
        )
      },
    },
    {
      id: 'actions',
      header: t('Actions'),
      cell: ({ row }) =>
        row.original.status === 'submitted' ? (
          <div className='flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end'>
            <Button
              variant='destructive'
              size='sm'
              className='w-full sm:w-auto'
              onClick={() => props.onReject(row.original)}
              disabled={props.acting}
            >
              {t('Reject')}
            </Button>
            <Button
              size='sm'
              className='w-full sm:w-auto'
              onClick={() => props.onApprove(row.original)}
              disabled={props.acting}
            >
              {t('Approve')}
            </Button>
          </div>
        ) : null,
    },
  ]

  const { table } = useDataTable({
    data: query.data?.items ?? [],
    columns,
    columnFilters,
    onColumnFiltersChange: (updater) => {
      setColumnFilters(updater)
      setPagination((value) => ({ ...value, pageIndex: 0 }))
    },
    globalFilter: props.search,
    onGlobalFilterChange: (updater) => {
      const next =
        typeof updater === 'function' ? updater(props.search) : updater
      props.onSearchChange(String(next ?? '').trim())
      setPagination((value) => ({ ...value, pageIndex: 0 }))
    },
    pagination,
    onPaginationChange: setPagination,
    manualPagination: true,
    manualFiltering: true,
    totalCount: query.data?.total ?? 0,
  })

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={query.isPending}
      isFetching={query.isFetching}
      isError={query.isError}
      errorTitle={t('Failed to load top-up reviews')}
      errorDescription={t('Check your connection and try again.')}
      onRetry={() => void query.refetch()}
      emptyIcon={ListChecks}
      emptyTitle={t('No review submissions found')}
      emptyDescription={t(
        'Bank transfer proofs that need a decision will appear here.'
      )}
      skeletonKeyPrefix='topup-reviews-skeleton'
      toolbarProps={{
        searchPlaceholder: t('Search user or order number'),
        searchDebounceMs: 500,
        filters: [
          {
            columnId: 'status',
            title: t('Status'),
            options: [
              { value: 'submitted', label: t('Submitted') },
              { value: 'approved', label: t('Approved') },
              { value: 'rejected', label: t('Rejected') },
            ],
            singleSelect: true,
          },
        ],
      }}
    />
  )
}
