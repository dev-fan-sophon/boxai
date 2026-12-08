import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  approveTopUpReview,
  completeOrder,
  isApiSuccess,
  rejectTopUpReview,
} from '@/features/billing/api'
import { BILLING_QUERY_KEYS } from '@/features/billing/constants'
import type { TopUpReview, TopupRecord } from '@/features/billing/types'

import { TopUpOrdersTable } from './components/topup-orders-table'
import { TopUpReviewsTable } from './components/topup-reviews-table'
import { formatOrderMoney } from './lib/format-order-money'

/**
 * @param embedded When true, omit page chrome so the host (Pricing Center tab)
 *   owns the title and layout.
 */
export function TopUpReviews(props: { embedded?: boolean } = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'reviews' | 'orders'>('reviews')

  const [reviewSearch, setReviewSearch] = useState('')
  const [acting, setActing] = useState(false)
  const [approveTarget, setApproveTarget] = useState<TopUpReview | null>(null)
  const [rejectItem, setRejectItem] = useState<TopUpReview | null>(null)
  const [rejectConfirmOpen, setRejectConfirmOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [completeTarget, setCompleteTarget] = useState<TopupRecord | null>(null)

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

  const panel = (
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
        <TabsTrigger value='reviews'>{t('Payment proof reviews')}</TabsTrigger>
        <TabsTrigger value='orders'>{t('All orders')}</TabsTrigger>
      </TabsList>
      <TabsContent value='reviews' className='min-h-0 flex-1'>
        <TopUpReviewsTable
          search={reviewSearch}
          onSearchChange={setReviewSearch}
          acting={acting}
          onApprove={setApproveTarget}
          onReject={setRejectItem}
        />
      </TabsContent>
      <TabsContent value='orders' className='min-h-0 flex-1'>
        <TopUpOrdersTable
          acting={acting}
          onReviewProof={(tradeNo) => {
            setReviewSearch(tradeNo)
            setActiveTab('reviews')
          }}
          onComplete={setCompleteTarget}
        />
      </TabsContent>
    </Tabs>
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
