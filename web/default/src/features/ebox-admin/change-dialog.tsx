import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Input } from '@/components/ui/input'
import { getCurrencyLabel } from '@/lib/currency'
import {
  formatQuota,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'

import { type Change, type Team, keys, update } from './api'

export function ChangeDialog({
  team: current,
  change,
  close,
  saved,
}: {
  team: Team
  change: Change
  close: () => void
  saved: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [team] = useState(current)
  const [amount, setAmount] = useState(
    change.kind === 'limit'
      ? String(quotaUnitsToDollars(change.member.monthly_limit))
      : ''
  )
  const [note, setNote] = useState('')
  const quota = parseQuotaFromDollars(Number(amount))
  const mutation = useMutation({
    mutationFn: () => update(team, change, quota, note.trim()),
    retry: false,
    onSuccess: () => {
      toast.success(t('Updated successfully'))
      void client.invalidateQueries({ queryKey: keys })
      saved()
    },
  })
  const target =
    'member' in change
      ? ` · ${change.member.username} #${change.member.user_id}`
      : ''
  let title: string
  let hint = ''
  let destructive = false
  let disabled = false
  switch (change.kind) {
    case 'quota':
      title = t('Adjust balance')
      hint = t(
        'A team pays for its members’ Ebox use from its balance. Enter a negative amount to correct a balance.'
      )
      destructive = quota < 0
      disabled =
        !note.trim() ||
        !quota ||
        !Number.isSafeInteger(quota) ||
        !Number.isSafeInteger(team.quota + quota)
      break
    case 'limit':
      title = t('Monthly limit')
      hint = t('Enter 0 for no limit. Usage resets monthly at 00:00 UTC.')
      disabled =
        !amount ||
        !Number.isSafeInteger(quota) ||
        Number(amount) < 0 ||
        (!quota && Number(amount) !== 0) ||
        quota === change.member.monthly_limit
      break
    case 'status':
      destructive = team.status === 1
      title = destructive ? t('Disable') : t('Enable')
      hint = t(
        'Each workspace is one team. Disabling a workspace keeps its members but stops them from using Ebox and from inviting anyone.'
      )
      break
    case 'role':
      destructive = change.member.role === 'admin'
      title = destructive ? t('Change to member') : t('Make workspace admin')
      break
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) close()
      }}
      title={title}
      desc={
        <div className='grid gap-2'>
          <strong className='text-foreground wrap-anywhere'>
            {team.name} #{team.id}
            {target}
          </strong>
          {hint}
        </div>
      }
      disabled={disabled}
      isLoading={mutation.isPending}
      destructive={destructive}
      confirmText={t('Confirm')}
      handleConfirm={() => mutation.mutate()}
    >
      {(change.kind === 'quota' || change.kind === 'limit') && (
        <label className='grid gap-2 text-sm'>
          {t('Amount')} ({getCurrencyLabel()})
          <Input
            type='number'
            step='any'
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      )}
      {change.kind === 'quota' && (
        <>
          <div className='bg-muted rounded-lg p-3 text-sm tabular-nums'>
            {t('Team balance')}: {formatQuota(team.quota)} →{' '}
            {formatQuota(team.quota + quota)}
          </div>
          <label className='grid gap-2 text-sm'>
            {t('Reason')}
            <Input
              value={note}
              maxLength={160}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </>
      )}
      {mutation.isError && (
        <p role='alert' className='text-destructive text-sm'>
          {mutation.error.message}
        </p>
      )}
    </ConfirmDialog>
  )
}
