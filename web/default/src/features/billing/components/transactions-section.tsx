import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import {
  Search,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  Receipt,
} from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { toIntlLocale } from '@/i18n/languages'
import { formatCurrencyFromUSD } from '@/lib/currency'

import { useBillingHistory } from '../hooks/use-billing-history'
import { formatCurrency } from '../lib'
import {
  getStatusConfig,
  getPaymentMethodName,
  formatTimestamp,
} from '../lib/billing'
import { CancelTopUpButton } from '../promotions/cancel-topup-button'
import { OrderExpiry } from '../promotions/order-expiry'
import { useOrderExpired } from '../promotions/use-order-expired'
import { SePayDialog } from '../sepay/sepay-dialog'
import type { TopupRecord } from '../types'
import { TopUpProofDialog } from './dialogs/top-up-proof-dialog'
import { DiscountSummary } from './discount-summary'

const SKELETON_KEYS = ['one', 'two', 'three', 'four', 'five']

interface TransactionRowProps {
  record: TopupRecord
  isAdmin: boolean
  completing: boolean
  copiedText: string | null
  onCopy: (value: string) => void
  onComplete: (tradeNo: string) => void
  onSubmitProof: (tradeNo: string) => void
  onOpenSePay: (tradeNo: string) => void
  onRefresh: () => void
}

function TransactionRow(props: TransactionRowProps) {
  const { t, i18n } = useTranslation()
  const record = props.record
  const expired = useOrderExpired(record.expires_at)
  const statusConfig = getStatusConfig(record.status)
  const isBankQR =
    record.payment_method === 'bank_qr' || record.payment_provider === 'bank_qr'
  const isSePay =
    record.payment_method === 'sepay' || record.payment_provider === 'sepay'
  const formattedPaidAmount =
    isBankQR || isSePay
      ? new Intl.NumberFormat(toIntlLocale(i18n.language), {
          style: 'currency',
          currency: 'VND',
          maximumFractionDigits: 0,
        }).format(record.money)
      : formatCurrency(record.money)

  return (
    <div className='bg-card ring-border rounded-xl p-4 ring-1'>
      <div className='flex items-start justify-between gap-2'>
        <div className='min-w-0 flex-1 space-y-1'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <code
              className='text-foreground min-w-0 truncate font-mono text-sm'
              title={record.trade_no}
            >
              {record.trade_no}
            </code>
            <Button
              variant='ghost'
              size='sm'
              className='h-5 w-5 p-0'
              onClick={() => props.onCopy(record.trade_no)}
              aria-label={t('Copy')}
            >
              {props.copiedText === record.trade_no ? (
                <Check className='h-3 w-3' />
              ) : (
                <Copy className='h-3 w-3' />
              )}
            </Button>
            {props.isAdmin && record.user_id != null && (
              <StatusBadge
                label={`${t('User ID')}: ${record.user_id}`}
                variant='neutral'
                size='sm'
                copyText={String(record.user_id)}
              />
            )}
          </div>
          <div className='text-muted-foreground text-xs'>
            {formatTimestamp(record.create_time)}
          </div>
        </div>
        <StatusBadge
          label={t(statusConfig.label)}
          variant={statusConfig.variant}
          showDot
          copyable={false}
        />
      </div>

      <div className='mt-3 grid grid-cols-2 gap-3 sm:mt-4 sm:grid-cols-3 sm:gap-4'>
        <div className='space-y-1'>
          <Label className='text-muted-foreground text-xs'>
            {t('Payment Method')}
          </Label>
          <div className='text-sm font-medium'>
            {getPaymentMethodName(record.payment_method, t)}
          </div>
        </div>
        <div className='space-y-1'>
          <Label className='text-muted-foreground text-xs'>{t('Amount')}</Label>
          <div className='text-sm font-semibold'>
            {formatCurrencyFromUSD(record.amount, {
              digitsLarge: 2,
              digitsSmall: 2,
              abbreviate: false,
            })}
          </div>
        </div>
        <div className='space-y-1'>
          <Label className='text-muted-foreground text-xs'>
            {t('Payment')}
          </Label>
          <div className='text-sm font-semibold tabular-nums'>
            {formattedPaidAmount}
          </div>
        </div>
      </div>

      {isBankQR && (
        <div className='mt-3 space-y-2'>
          <DiscountSummary
            snapshot={record}
            paid={record.paid_amount || record.money}
          />
          {record.status === 'pending' &&
            record.submission_status !== 'submitted' && (
              <OrderExpiry expiresAt={record.expires_at} />
            )}
          {record.submission_status === 'submitted' && (
            <p className='text-sm'>
              {t('Payment proof submitted. Please wait for review.')}
            </p>
          )}
        </div>
      )}
      {isSePay && !props.isAdmin && (
        <Button
          variant='outline'
          onClick={() => props.onOpenSePay(record.trade_no)}
        >
          {t('View payment')}
        </Button>
      )}
      {props.isAdmin &&
        record.status === 'pending' &&
        !isBankQR &&
        !isSePay && (
          <div className='mt-4 flex justify-end'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => props.onComplete(record.trade_no)}
              disabled={props.completing}
            >
              {t('Complete Order')}
            </Button>
          </div>
        )}
      {!props.isAdmin &&
        record.status === 'pending' &&
        isBankQR &&
        record.submission_status !== 'submitted' &&
        record.submission_status !== 'approved' && (
          <div className='mt-4 flex flex-wrap justify-end gap-2'>
            <CancelTopUpButton
              tradeNo={record.trade_no}
              onCancelled={props.onRefresh}
            />
            <Button
              size='sm'
              variant='outline'
              disabled={expired}
              onClick={() => props.onSubmitProof(record.trade_no)}
            >
              {t('Submit payment proof')}
            </Button>
          </div>
        )}
    </div>
  )
}

/**
 * Top-up order history rendered inline on the billing page.
 */
export function TransactionsSection() {
  const { t } = useTranslation()
  const {
    records,
    total,
    page,
    pageSize,
    keyword,
    loading,
    isError,
    hasData,
    completing,
    isAdmin,
    handlePageChange,
    handlePageSizeChange,
    handleSearch,
    handleCompleteOrder,
    refresh,
  } = useBillingHistory()

  const [confirmTradeNo, setConfirmTradeNo] = useState<string | null>(null)
  const [proofTradeNo, setProofTradeNo] = useState<string | null>(null)
  const [sepayTradeNo, setSepayTradeNo] = useState<string | null>(null)
  const { copyToClipboard, copiedText } = useCopyToClipboard({ notify: false })

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const handleConfirmComplete = async () => {
    if (!confirmTradeNo) return
    const success = await handleCompleteOrder(confirmTradeNo)
    if (success) setConfirmTradeNo(null)
  }

  let recordsContent
  if (loading) {
    recordsContent = (
      <div className='space-y-3'>
        {SKELETON_KEYS.map((key) => (
          <div key={key} className='rounded-lg border p-3 sm:p-4'>
            <Skeleton className='h-4 w-48' />
            <Skeleton className='mt-2 h-3 w-32' />
            <div className='mt-3 grid grid-cols-3 gap-3'>
              <Skeleton className='h-3 w-full' />
              <Skeleton className='h-3 w-full' />
              <Skeleton className='h-3 w-full' />
            </div>
          </div>
        ))}
      </div>
    )
  } else if (isError && !hasData) {
    recordsContent = (
      <ErrorState
        title={t('Failed to load billing history')}
        description={t('Check your connection and try again.')}
        onRetry={() => void refresh()}
        className='min-h-60'
      />
    )
  } else if (records.length === 0) {
    recordsContent = (
      <div className='text-muted-foreground flex min-h-40 flex-col items-center justify-center py-10 text-center'>
        <p className='text-sm font-medium'>{t('No billing records found')}</p>
        <p className='mt-1 text-xs'>
          {keyword
            ? t('Try adjusting your search')
            : t('Your transaction history will appear here')}
        </p>
      </div>
    )
  } else {
    recordsContent = (
      <div className='space-y-3'>
        {records.map((record) => (
          <TransactionRow
            key={record.id}
            record={record}
            isAdmin={isAdmin}
            completing={completing}
            copiedText={copiedText}
            onCopy={copyToClipboard}
            onComplete={setConfirmTradeNo}
            onSubmitProof={setProofTradeNo}
            onOpenSePay={setSepayTradeNo}
            onRefresh={() => void refresh()}
          />
        ))}
      </div>
    )
  }

  return (
    <>
      <TitledCard
        title={t('Billing History')}
        description={t(
          'View your topup transaction records and payment history'
        )}
        icon={<Receipt className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
        contentClassName='space-y-3'
      >
        <div className='flex items-center gap-2'>
          <div className='relative flex-1'>
            <Search className='text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2' />
            <Input
              placeholder={t('Search by order number...')}
              value={keyword}
              onChange={(e) => handleSearch(e.target.value)}
              className='h-9 pl-10'
            />
          </div>
          <Select
            items={[
              { value: '10', label: t('10 / page') },
              { value: '20', label: t('20 / page') },
              { value: '50', label: t('50 / page') },
              { value: '100', label: t('100 / page') },
            ]}
            value={pageSize.toString()}
            onValueChange={(value) =>
              value !== null && handlePageSizeChange(Number.parseInt(value))
            }
          >
            <SelectTrigger className='h-9 w-[92px] sm:w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                <SelectItem value='10'>{t('10 / page')}</SelectItem>
                <SelectItem value='20'>{t('20 / page')}</SelectItem>
                <SelectItem value='50'>{t('50 / page')}</SelectItem>
                <SelectItem value='100'>{t('100 / page')}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {recordsContent}

        {!loading && records.length > 0 && (
          <div className='flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:justify-between'>
            <div className='text-muted-foreground text-xs sm:text-sm'>
              {t('Showing')} {(page - 1) * pageSize + 1}-
              {Math.min(page * pageSize, total)} {t('of')} {total}
            </div>
            <div className='flex items-center gap-2'>
              <Button
                variant='outline'
                size='sm'
                onClick={() => handlePageChange(page - 1)}
                disabled={page <= 1}
                className='h-8 w-8 p-0'
                aria-label={t('Previous')}
              >
                <ChevronLeft className='h-4 w-4' />
              </Button>
              <div className='text-muted-foreground flex items-center gap-1 text-sm'>
                <span className='font-medium'>{page}</span>
                <span>/</span>
                <span>{totalPages}</span>
              </div>
              <Button
                variant='outline'
                size='sm'
                onClick={() => handlePageChange(page + 1)}
                disabled={page >= totalPages}
                className='h-8 w-8 p-0'
                aria-label={t('Next')}
              >
                <ChevronRight className='h-4 w-4' />
              </Button>
            </div>
          </div>
        )}
      </TitledCard>

      <AlertDialog
        open={!!confirmTradeNo}
        onOpenChange={(open) => !open && setConfirmTradeNo(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Complete Order')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'Are you sure you want to manually complete this order? The user will be credited with the corresponding quota.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={completing}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmComplete}
              disabled={completing}
            >
              {completing ? t('Processing...') : t('Confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SePayDialog
        tradeNo={sepayTradeNo}
        onClose={() => setSepayTradeNo(null)}
      />
      <TopUpProofDialog
        open={proofTradeNo !== null}
        onOpenChange={(open) => !open && setProofTradeNo(null)}
        tradeNo={proofTradeNo}
        expiresAt={
          records.find((record) => record.trade_no === proofTradeNo)?.expires_at
        }
        onSubmitted={() => void refresh()}
      />
    </>
  )
}
