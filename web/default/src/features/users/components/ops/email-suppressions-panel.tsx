import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Plus, Trash2 } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import { useDebounce } from '@/hooks/use-debounce'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import {
  addEmailSuppression,
  listEmailSuppressions,
  removeEmailSuppression,
} from '../../api'
import type { EmailSuppression } from '../../types'

const SUPPRESSION_REASON: Record<
  EmailSuppression['reason'],
  { labelKey: string; variant: 'secondary' | 'destructive' | 'outline' }
> = {
  unsubscribe: { labelKey: 'Unsubscribed', variant: 'secondary' },
  bounce: { labelKey: 'Bounced', variant: 'destructive' },
  manual: { labelKey: 'Blocked', variant: 'outline' },
}

export function EmailSuppressionsPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canSendCampaign = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
    ADMIN_PERMISSION_ACTIONS.CAMPAIGN
  )
  const [keyword, setKeyword] = useState('')
  const [email, setEmail] = useState('')
  const debouncedKeyword = useDebounce(keyword, 300)

  const suppressionsQuery = useQuery({
    queryKey: ['user-ops', 'email-suppressions', debouncedKeyword],
    queryFn: () =>
      listEmailSuppressions({ keyword: debouncedKeyword, p: 1, page_size: 50 }),
    select: (res) => (res.success ? res.data : undefined),
  })
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: ['user-ops', 'email-suppressions'],
    })

  const addMutation = useMutation({
    mutationFn: () => addEmailSuppression(email.trim(), ''),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Address blocked from campaigns'))
      setEmail('')
      refresh()
    },
  })
  const removeMutation = useMutation({
    mutationFn: (address: string) => removeEmailSuppression(address),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Address can receive campaigns again'))
      refresh()
    },
  })

  const items = suppressionsQuery.data?.items ?? []

  return (
    <PanelWrapper
      title={t('Suppression list')}
      description={t(
        'Addresses that never receive campaigns: unsubscribes, permanent bounces, and manual blocks.'
      )}
      loading={suppressionsQuery.isLoading}
      height='h-32'
    >
      <div className='space-y-3'>
        <div className='flex flex-wrap gap-2'>
          <Input
            className='max-w-64'
            value={keyword}
            placeholder={t('Search email')}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <form
            className='ml-auto flex gap-2'
            onSubmit={(event) => {
              event.preventDefault()
              if (canSendCampaign && email.trim()) addMutation.mutate()
            }}
          >
            <Input
              type='email'
              className='w-56'
              value={email}
              disabled={!canSendCampaign}
              aria-label={t('Email to block')}
              placeholder='name@example.com'
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button
              type='submit'
              variant='outline'
              size='sm'
              className='h-9'
              disabled={
                !canSendCampaign || !email.trim() || addMutation.isPending
              }
              title={
                !canSendCampaign
                  ? t('No permission to perform this action')
                  : undefined
              }
            >
              <Plus />
              {t('Block')}
            </Button>
          </form>
        </div>
        {items.length === 0 ? (
          <p className='text-muted-foreground py-4 text-center text-xs'>
            {t('No suppressed addresses.')}
          </p>
        ) : (
          <div className='max-h-72 overflow-auto'>
            <table className='w-full text-xs'>
              <thead className='text-muted-foreground'>
                <tr>
                  <th className='pb-2 text-left font-medium'>{t('Email')}</th>
                  <th className='pb-2 text-left font-medium'>{t('Reason')}</th>
                  <th className='pb-2 text-left font-medium'>{t('Detail')}</th>
                  <th className='pb-2 text-right font-medium'>{t('Added')}</th>
                  <th className='pb-2' />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const reason = SUPPRESSION_REASON[item.reason]
                  return (
                    <tr key={item.id}>
                      <td className='max-w-48 truncate py-1.5'>{item.email}</td>
                      <td className='py-1.5'>
                        <Badge variant={reason?.variant ?? 'outline'}>
                          {t(reason?.labelKey ?? item.reason)}
                        </Badge>
                      </td>
                      <td className='text-muted-foreground max-w-56 truncate py-1.5'>
                        {item.detail}
                      </td>
                      <td className='py-1.5 text-right whitespace-nowrap'>
                        {formatTimestamp(item.created_at)}
                      </td>
                      <td className='py-1.5 text-right'>
                        <Button
                          variant='ghost'
                          size='icon-xs'
                          aria-label={t('Remove from suppression list')}
                          title={
                            !canSendCampaign
                              ? t('No permission to perform this action')
                              : undefined
                          }
                          disabled={
                            !canSendCampaign || removeMutation.isPending
                          }
                          onClick={() => {
                            if (!canSendCampaign) return
                            removeMutation.mutate(item.email)
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </PanelWrapper>
  )
}
