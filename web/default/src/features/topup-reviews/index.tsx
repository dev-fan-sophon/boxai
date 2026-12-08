import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import {
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Receipt,
  Search,
} from '@/components/icons'
import { PageFooterPortal, SectionPageLayout } from '@/components/layout'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  approveTopUpReview,
  completeOrder,
  getAllBillingHistory,
  getTopUpReviews,
  isApiSuccess,
  rejectTopUpReview,
} from '@/features/billing/api'
import { DiscountSummary } from '@/features/billing/components/discount-summary'
import { BILLING_QUERY_KEYS } from '@/features/billing/constants'
import type {
  TopUpReview,
  TopUpSubmissionStatus,
  TopupRecord,
  TopupStatus,
} from '@/features/billing/types'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { formatCurrencyUSD, formatNumber } from '@/lib/format'
import { formatDateTimeObject } from '@/lib/time'

const PAGE_SIZE = 12
const SKELETON_KEYS = ['first', 'second', 'third', 'fourth']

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

function formatOrderMoney(order: TopupRecord): string {
  const rec = order as TopupRecord & {
    face_currency?: string
    face_amount_minor?: number
    amount_unit?: string
  }
  if (
    rec.face_currency?.toUpperCase() === 'VND' &&
    rec.face_amount_minor &&
    rec.face_amount_minor > 0
  ) {
    const vndLabel = `${formatNumber(rec.face_amount_minor)} ₫`
    if (rec.amount_unit === 'usd_cent' && rec.amount > 0) {
      return `${vndLabel} (${formatCurrencyUSD(rec.amount / 100)})`
    }
    return vndLabel
  }
  return formatCurrencyUSD(order.money)
}

/**
 * @param embedded When true, omit page chrome so the host (Pricing Center tab)
 *   owns the title and layout.
 */
export function TopUpReviews(props: { embedded?: boolean } = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'reviews' | 'orders'>('reviews')

  // Proof reviews state
  const [status, setStatus] = useState('submitted')
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [acting, setActing] = useState(false)
  const [approveTarget, setApproveTarget] = useState<TopUpReview | null>(null)
  const [rejectItem, setRejectItem] = useState<TopUpReview | null>(null)
  const [rejectConfirmOpen, setRejectConfirmOpen] = useState(false)
  const [reason, setReason] = useState('')

  // All orders state
  const [orderKeywordInput, setOrderKeywordInput] = useState('')
  const [orderSearch, setOrderSearch] = useState('')
  const [orderPage, setOrderPage] = useState(1)
  const [completeTarget, setCompleteTarget] = useState<TopupRecord | null>(null)

  const reviewsQuery = useQuery({
    queryKey: ['admin', 'topup-reviews', status, search, page],
    enabled: activeTab === 'reviews',
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: async () => {
      const response = await getTopUpReviews({
        status,
        keyword: search,
        page,
        page_size: PAGE_SIZE,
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

  const items = reviewsQuery.data?.items ?? []
  const total = reviewsQuery.data?.total ?? 0
  const loading = reviewsQuery.isPending

  const ordersQuery = useQuery({
    queryKey: [
      ...BILLING_QUERY_KEYS.history,
      'admin-all-orders',
      orderPage,
      PAGE_SIZE,
      orderSearch,
    ],
    enabled: activeTab === 'orders',
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const response = await getAllBillingHistory(
        orderPage,
        PAGE_SIZE,
        orderSearch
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

  const confirmApprove = async () => {
    if (!approveTarget) return
    setActing(true)
    try {
      const response = await approveTopUpReview(approveTarget.id)
      if (response.success || response.message === 'success') {
        toast.success(t('Payment proof approved'))
        setApproveTarget(null)
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: ['admin', 'topup-reviews'],
          }),
          queryClient.invalidateQueries({
            queryKey: ['admin', 'topup-pending-reviews'],
          }),
          queryClient.invalidateQueries({
            queryKey: BILLING_QUERY_KEYS.history,
          }),
        ])
      } else {
        toast.error(response.message || t('Review failed'))
      }
    } catch {
      toast.error(t('Review failed'))
    } finally {
      setActing(false)
    }
  }

  const confirmReject = async () => {
    if (!rejectItem || !reason.trim()) return
    setActing(true)
    try {
      const response = await rejectTopUpReview(rejectItem.id, reason.trim())
      if (response.success || response.message === 'success') {
        toast.success(t('Payment proof rejected'))
        setRejectConfirmOpen(false)
        setRejectItem(null)
        setReason('')
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: ['admin', 'topup-reviews'],
          }),
          queryClient.invalidateQueries({
            queryKey: ['admin', 'topup-pending-reviews'],
          }),
        ])
      } else {
        toast.error(response.message || t('Review failed'))
      }
    } catch {
      toast.error(t('Review failed'))
    } finally {
      setActing(false)
    }
  }

  const confirmManualComplete = async () => {
    if (!completeTarget) return
    setActing(true)
    try {
      const response = await completeOrder({
        trade_no: completeTarget.trade_no,
      })
      if (isApiSuccess(response)) {
        toast.success(t('Order completed successfully'))
        setCompleteTarget(null)
        await queryClient.invalidateQueries({
          queryKey: BILLING_QUERY_KEYS.history,
        })
      } else {
        toast.error(response.message || t('Failed to complete order'))
      }
    } catch {
      toast.error(t('Failed to complete order'))
    } finally {
      setActing(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const orders = ordersQuery.data?.items ?? []
  const ordersTotal = ordersQuery.data?.total ?? 0
  const ordersTotalPages = Math.max(1, Math.ceil(ordersTotal / PAGE_SIZE))

  const reviewsTabBody = (
    <div className='flex h-full min-h-0 flex-col gap-4'>
      <form
        className='flex shrink-0 flex-wrap items-center gap-2'
        onSubmit={(event) => {
          event.preventDefault()
          setPage(1)
          setSearch(keyword.trim())
        }}
      >
        <div className='relative min-w-0 basis-full sm:max-w-sm sm:min-w-48 sm:flex-1 sm:basis-auto'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('Search user or order number')}
            className='h-8 pl-8'
            aria-label={t('Search user or order number')}
          />
        </div>
        <Select
          items={[
            { value: 'submitted', label: t('Submitted') },
            { value: 'approved', label: t('Approved') },
            { value: 'rejected', label: t('Rejected') },
            { value: '', label: t('All statuses') },
          ]}
          value={status}
          onValueChange={(value) => {
            setStatus(value || '')
            setPage(1)
          }}
        >
          <SelectTrigger
            size='sm'
            className='w-auto min-w-36'
            aria-label={t('Status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value='submitted'>{t('Submitted')}</SelectItem>
            <SelectItem value='approved'>{t('Approved')}</SelectItem>
            <SelectItem value='rejected'>{t('Rejected')}</SelectItem>
            <SelectItem value=''>{t('All statuses')}</SelectItem>
          </SelectContent>
        </Select>
        <Button type='submit' size='sm' variant='outline'>
          <Search data-icon='inline-start' aria-hidden='true' />
          {t('Search')}
        </Button>
      </form>
      {loading && (
        <div className='min-h-0 space-y-3 overflow-auto'>
          {SKELETON_KEYS.map((key) => (
            <Skeleton key={key} className='h-16' />
          ))}
        </div>
      )}
      {!loading && reviewsQuery.isError && (
        <ErrorState
          title={t('Failed to load top-up reviews')}
          description={t('Check your connection and try again.')}
          onRetry={() => void reviewsQuery.refetch()}
        />
      )}
      {!loading && !reviewsQuery.isError && items.length === 0 && (
        <EmptyState
          icon={ListChecks}
          title={t('No review submissions found')}
          description={t(
            'Bank transfer proofs that need a decision will appear here.'
          )}
        />
      )}
      {!loading && !reviewsQuery.isError && items.length > 0 && (
        <div
          className='bg-card ring-border min-h-0 flex-1 overflow-auto rounded-2xl ring-1'
          data-testid='topup-review-scroll'
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('User')}</TableHead>
                <TableHead>{t('Amount')}</TableHead>
                <TableHead>{t('Submitted at')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Details')}</TableHead>
                <TableHead>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className='min-w-40'>
                      <p className='font-medium'>{item.username}</p>
                      <code className='text-muted-foreground text-xs break-all'>
                        {item.trade_no}
                      </code>
                    </div>
                  </TableCell>
                  <TableCell className='whitespace-nowrap'>
                    {new Intl.NumberFormat(getCurrentIntlLocale(), {
                      style: 'currency',
                      currency: item.currency || 'VND',
                    }).format(item.paid_amount || item.money)}
                  </TableCell>
                  <TableCell className='whitespace-nowrap'>
                    {formatDateTimeObject(new Date(item.submitted_at * 1000))}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      label={t(getStatusLabel(item.status))}
                      variant={getStatusVariant(item.status)}
                      copyable={false}
                    />
                  </TableCell>
                  <TableCell>
                    <details className='min-w-32 open:min-w-72'>
                      <summary className='cursor-pointer font-medium'>
                        {t('Details')}
                      </summary>
                      <div className='space-y-3 py-3'>
                        <dl className='grid grid-cols-1 gap-2 text-sm sm:grid-cols-2'>
                          <div>
                            <dt className='text-muted-foreground'>
                              {t('Target')}
                            </dt>
                            <dd>
                              {item.order_type === 'subscription'
                                ? item.plan_title || `#${item.plan_id}`
                                : t('Wallet balance')}
                            </dd>
                          </div>
                          <div>
                            <dt className='text-muted-foreground'>
                              {t('Amount')}
                            </dt>
                            <dd>
                              {new Intl.NumberFormat(getCurrentIntlLocale(), {
                                style: 'currency',
                                currency: item.currency || 'VND',
                              }).format(item.money)}
                            </dd>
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
                            <dt className='text-muted-foreground'>
                              {t('Submitted at')}
                            </dt>
                            <dd>
                              {formatDateTimeObject(
                                new Date(item.submitted_at * 1000)
                              )}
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
                  </TableCell>
                  <TableCell>
                    {item.status === 'submitted' && (
                      <div className='flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end'>
                        <Button
                          variant='destructive'
                          size='sm'
                          className='w-full sm:w-auto'
                          onClick={() => setRejectItem(item)}
                          disabled={acting}
                        >
                          {t('Reject')}
                        </Button>
                        <Button
                          size='sm'
                          className='w-full sm:w-auto'
                          onClick={() => setApproveTarget(item)}
                          disabled={acting}
                        >
                          {t('Approve')}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )

  const ordersTabBody = (
    <div className='flex h-full min-h-0 flex-col gap-4'>
      <form
        className='flex shrink-0 flex-wrap items-center gap-2'
        onSubmit={(event) => {
          event.preventDefault()
          setOrderPage(1)
          setOrderSearch(orderKeywordInput.trim())
        }}
      >
        <div className='relative min-w-0 basis-full sm:max-w-sm sm:min-w-48 sm:flex-1 sm:basis-auto'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            value={orderKeywordInput}
            onChange={(event) => setOrderKeywordInput(event.target.value)}
            placeholder={t('Search order number or user ID')}
            className='h-8 pl-8'
            aria-label={t('Search order number or user ID')}
          />
        </div>
        <Button type='submit' size='sm' variant='outline'>
          <Search data-icon='inline-start' aria-hidden='true' />
          {t('Search')}
        </Button>
      </form>

      {ordersQuery.isLoading && (
        <div className='min-h-0 space-y-3 overflow-auto'>
          {SKELETON_KEYS.map((key) => (
            <Skeleton key={key} className='h-14' />
          ))}
        </div>
      )}

      {!ordersQuery.isLoading && ordersQuery.isError && (
        <ErrorState
          title={t('Failed to load orders')}
          description={t('Check your connection and try again.')}
          onRetry={() => void ordersQuery.refetch()}
        />
      )}

      {!ordersQuery.isLoading &&
        !ordersQuery.isError &&
        orders.length === 0 && (
          <EmptyState
            icon={Receipt}
            title={t('No top-up orders found')}
            description={t('Top-up orders placed by users will appear here.')}
          />
        )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && (
        <div className='bg-card ring-border min-h-0 flex-1 overflow-auto rounded-2xl ring-1'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Order')}</TableHead>
                <TableHead>{t('Method')}</TableHead>
                <TableHead>{t('Amount')}</TableHead>
                <TableHead>{t('Created at')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead className='text-right'>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => {
                const statusMeta = getOrderStatusMeta(order.status)
                const isBankProofOrder =
                  order.payment_provider === 'bank_qr' ||
                  order.payment_provider === 'sepay' ||
                  order.payment_method === 'bank_qr'

                return (
                  <TableRow key={order.id}>
                    <TableCell>
                      <div className='min-w-44'>
                        <code className='text-foreground text-xs font-medium break-all'>
                          {order.trade_no}
                        </code>
                        <p className='text-muted-foreground text-2xs tabular-nums'>
                          {t('User #{{id}}', { id: order.user_id })}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className='whitespace-nowrap'>
                      <span className='text-xs capitalize'>
                        {order.payment_provider || order.payment_method || '-'}
                      </span>
                    </TableCell>
                    <TableCell className='whitespace-nowrap tabular-nums'>
                      {formatOrderMoney(order)}
                    </TableCell>
                    <TableCell className='whitespace-nowrap tabular-nums'>
                      {formatDateTimeObject(new Date(order.create_time * 1000))}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        label={t(statusMeta.labelKey)}
                        variant={statusMeta.variant}
                        copyable={false}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      {order.status === 'pending' && isBankProofOrder && (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => {
                            setKeyword(order.trade_no)
                            setSearch(order.trade_no)
                            setPage(1)
                            setActiveTab('reviews')
                          }}
                        >
                          {t('Review proof')}
                        </Button>
                      )}
                      {order.status === 'pending' && !isBankProofOrder && (
                        <Button
                          size='sm'
                          disabled={acting}
                          onClick={() => setCompleteTarget(order)}
                        >
                          {t('Complete order')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )

  const footerTotal = activeTab === 'reviews' ? total : ordersTotal
  const footerPage = activeTab === 'reviews' ? page : orderPage
  const footerPages = activeTab === 'reviews' ? totalPages : ordersTotalPages
  const handlePrevPage = () => {
    if (activeTab === 'reviews') {
      setPage((value) => value - 1)
    } else {
      setOrderPage((value) => value - 1)
    }
  }
  const handleNextPage = () => {
    if (activeTab === 'reviews') {
      setPage((value) => value + 1)
    } else {
      setOrderPage((value) => value + 1)
    }
  }

  const panel = (
    <>
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === 'reviews' || value === 'orders') {
            setActiveTab(value)
          }
        }}
        className='flex h-full min-h-0 flex-col gap-4'
      >
        <TabsList className='w-fit shrink-0'>
          <TabsTrigger value='reviews'>
            {t('Payment proof reviews')}
          </TabsTrigger>
          <TabsTrigger value='orders'>{t('All orders')}</TabsTrigger>
        </TabsList>
        <TabsContent value='reviews' className='min-h-0 flex-1'>
          {reviewsTabBody}
        </TabsContent>
        <TabsContent value='orders' className='min-h-0 flex-1'>
          {ordersTabBody}
        </TabsContent>
      </Tabs>

      <PageFooterPortal>
        <div className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
          <p className='text-muted-foreground text-sm'>
            {t('Total')}: {footerTotal}
          </p>
          <div className='flex items-center justify-end gap-2'>
            <Button
              variant='outline'
              size='icon-sm'
              aria-label={t('Previous page')}
              onClick={handlePrevPage}
              disabled={footerPage <= 1}
            >
              <ChevronLeft aria-hidden='true' />
            </Button>
            <span className='text-sm tabular-nums'>
              {footerPage} / {footerPages}
            </span>
            <Button
              variant='outline'
              size='icon-sm'
              aria-label={t('Next page')}
              onClick={handleNextPage}
              disabled={footerPage >= footerPages}
            >
              <ChevronRight aria-hidden='true' />
            </Button>
          </div>
        </div>
      </PageFooterPortal>
    </>
  )

  return (
    <>
      {props.embedded ? (
        panel
      ) : (
        <SectionPageLayout fixedContent>
          <SectionPageLayout.Title>
            {t('Top-up Reviews')}
          </SectionPageLayout.Title>
          <SectionPageLayout.Content>{panel}</SectionPageLayout.Content>
        </SectionPageLayout>
      )}
      <Dialog
        open={rejectItem !== null && !rejectConfirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            setRejectItem(null)
            setRejectConfirmOpen(false)
          }
        }}
        title={t('Reject payment proof')}
        description={t('Enter a reason, then confirm the rejection.')}
        contentClassName='sm:max-w-md'
      >
        <div className='space-y-3'>
          <Label htmlFor='reject-reason'>{t('Rejection reason')}</Label>
          <Textarea
            id='reject-reason'
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
          />
          <div className='flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'>
            <Button
              variant='outline'
              className='w-full sm:w-auto'
              onClick={() => setRejectItem(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              variant='destructive'
              className='w-full sm:w-auto'
              disabled={!reason.trim() || acting}
              onClick={() => setRejectConfirmOpen(true)}
            >
              {t('Reject')}
            </Button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={approveTarget !== null}
        isLoading={acting}
        onOpenChange={(open) => {
          if (!open && !acting) setApproveTarget(null)
        }}
        title={t('Approve this payment proof?')}
        desc={
          approveTarget
            ? `${approveTarget.username} · ${approveTarget.trade_no}`
            : ''
        }
        confirmText={t('Approve')}
        handleConfirm={() => void confirmApprove()}
      />

      <ConfirmDialog
        destructive
        open={rejectConfirmOpen && rejectItem !== null}
        isLoading={acting}
        onOpenChange={(open) => {
          if (!open && !acting) setRejectConfirmOpen(false)
        }}
        title={t('Reject this payment proof?')}
        desc={
          rejectItem ? `${rejectItem.username} · ${rejectItem.trade_no}` : ''
        }
        confirmText={t('Reject')}
        handleConfirm={() => void confirmReject()}
      />

      <ConfirmDialog
        open={completeTarget !== null}
        isLoading={acting}
        onOpenChange={(open) => {
          if (!open && !acting) setCompleteTarget(null)
        }}
        title={t('Complete this top-up order manually?')}
        desc={
          completeTarget
            ? `${completeTarget.trade_no} · ${formatOrderMoney(completeTarget)}`
            : ''
        }
        confirmText={t('Complete order')}
        handleConfirm={() => void confirmManualComplete()}
      />
    </>
  )
}
