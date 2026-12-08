import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type {
  ColumnDef,
  ColumnFiltersState,
  PaginationState,
} from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { Receipt } from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { getAllBillingHistory, isApiSuccess } from '@/features/billing/api'
import { BILLING_QUERY_KEYS } from '@/features/billing/constants'
import type { TopupRecord, TopupStatus } from '@/features/billing/types'
import { formatDateTimeObject } from '@/lib/time'

import { formatOrderMoney } from '../lib/format-order-money'

// The orders list has no column filters; the table still needs a stable value.
const NO_COLUMN_FILTERS: ColumnFiltersState = []

function getOrderStatusMeta(status: TopupStatus): {
  labelKey: string
  variant: 'success' | 'warning' | 'neutral'
} {
  if (status === 'success') return { labelKey: 'Completed', variant: 'success' }
  if (status === 'pending') return { labelKey: 'Pending', variant: 'warning' }
  if (status === 'cancelled') {
    return { labelKey: 'Cancelled', variant: 'neutral' }
  }
  return { labelKey: 'Expired', variant: 'neutral' }
}

type TopUpOrdersTableProps = {
  acting: boolean
  /** Bank transfer orders are settled by reviewing their payment proof. */
  onReviewProof: (tradeNo: string) => void
  onComplete: (order: TopupRecord) => void
}

export function TopUpOrdersTable(props: TopUpOrdersTableProps) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })

  const query = useQuery({
    queryKey: [
      ...BILLING_QUERY_KEYS.history,
      'admin-all-orders',
      pagination.pageIndex + 1,
      pagination.pageSize,
      search,
    ],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await getAllBillingHistory(
        pagination.pageIndex + 1,
        pagination.pageSize,
        search
      )
      if (!isApiSuccess(response) || !response.data) {
        throw new Error(response.message || t('Failed to load orders'))
      }
      return {
        items: response.data.items || [],
        total: response.data.total || 0,
      }
    },
  })

  const columns: ColumnDef<TopupRecord>[] = [
    {
      id: 'order',
      header: t('Order'),
      meta: { mobileTitle: true },
      cell: ({ row }) => (
        <div className='min-w-44'>
          <code className='text-foreground text-xs font-medium break-all'>
            {row.original.trade_no}
          </code>
          <p className='text-muted-foreground text-2xs tabular-nums'>
            {t('User #{{id}}', { id: row.original.user_id })}
          </p>
        </div>
      ),
    },
    {
      id: 'method',
      header: t('Method'),
      cell: ({ row }) => (
        <span className='text-xs whitespace-nowrap capitalize'>
          {row.original.payment_provider || row.original.payment_method || '-'}
        </span>
      ),
    },
    {
      id: 'amount',
      header: t('Amount'),
      cell: ({ row }) => (
        <span className='whitespace-nowrap tabular-nums'>
          {formatOrderMoney(row.original)}
        </span>
      ),
    },
    {
      id: 'created_at',
      header: t('Created at'),
      cell: ({ row }) => (
        <span className='whitespace-nowrap tabular-nums'>
          {formatDateTimeObject(new Date(row.original.create_time * 1000))}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row }) => {
        const statusMeta = getOrderStatusMeta(row.original.status)
        return (
          <StatusBadge
            label={t(statusMeta.labelKey)}
            variant={statusMeta.variant}
            copyable={false}
          />
        )
      },
    },
    {
      id: 'actions',
      header: () => <div className='text-right'>{t('Actions')}</div>,
      cell: ({ row }) => {
        const order = row.original
        if (order.status !== 'pending') return null
        const isBankProofOrder =
          order.payment_provider === 'bank_qr' ||
          order.payment_provider === 'sepay' ||
          order.payment_method === 'bank_qr'
        return (
          <div className='text-right'>
            {isBankProofOrder ? (
              <Button
                size='sm'
                variant='outline'
                onClick={() => props.onReviewProof(order.trade_no)}
              >
                {t('Review proof')}
              </Button>
            ) : (
              <Button
                size='sm'
                disabled={props.acting}
                onClick={() => props.onComplete(order)}
              >
                {t('Complete order')}
              </Button>
            )}
          </div>
        )
      },
    },
  ]

  const { table } = useDataTable({
    data: query.data?.items ?? [],
    columns,
    columnFilters: NO_COLUMN_FILTERS,
    globalFilter: search,
    onGlobalFilterChange: (updater) => {
      const next = typeof updater === 'function' ? updater(search) : updater
      setSearch(String(next ?? '').trim())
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
      errorTitle={t('Failed to load orders')}
      errorDescription={t('Check your connection and try again.')}
      onRetry={() => void query.refetch()}
      emptyIcon={Receipt}
      emptyTitle={t('No top-up orders found')}
      emptyDescription={t('Top-up orders placed by users will appear here.')}
      skeletonKeyPrefix='topup-orders-skeleton'
      toolbarProps={{
        searchPlaceholder: t('Search order number or user ID'),
        searchDebounceMs: 500,
      }}
    />
  )
}
