import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { handleServerError } from '@/lib/handle-server-error'

import { cancelTopUp } from './api'

export function CancelTopUpButton(props: {
  tradeNo: string
  onCancelled: () => void
}) {
  const { t } = useTranslation()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const mutation = useMutation({
    mutationFn: () => cancelTopUp(props.tradeNo),
    onSuccess: () => {
      toast.success(t('Order cancelled'))
      props.onCancelled()
    },
    onError: (error) => {
      if (error instanceof Error) toast.error(error.message)
      else handleServerError(error)
    },
  })
  return (
    <>
      <Button
        variant='outline'
        disabled={mutation.isPending}
        onClick={() => setConfirmOpen(true)}
      >
        {t('Cancel order')}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Cancel order')}
        desc={t(
          'Cancel this unpaid order? Do not transfer funds after cancellation.'
        )}
        confirmText={t('Cancel order')}
        destructive
        isLoading={mutation.isPending}
        handleConfirm={() => {
          setConfirmOpen(false)
          mutation.mutate()
        }}
      />
    </>
  )
}
