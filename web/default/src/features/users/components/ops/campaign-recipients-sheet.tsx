import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDebounce } from '@/hooks/use-debounce'
import { formatNumber, formatTimestamp } from '@/lib/format'

import { listCampaignRecipients } from '../../api'
import type { CampaignRecipientStatus, UserCampaign } from '../../types'

const PAGE_SIZE = 50

const RECIPIENT_STATUS: Array<{
  value: '' | CampaignRecipientStatus
  labelKey: string
}> = [
  { value: '', labelKey: 'All' },
  { value: 'sent', labelKey: 'Delivered' },
  { value: 'pending', labelKey: 'Queued' },
  { value: 'failed', labelKey: 'Failed' },
  { value: 'skipped', labelKey: 'Skipped' },
]

const RECIPIENT_VARIANT: Record<
  CampaignRecipientStatus,
  'success' | 'info' | 'destructive' | 'outline'
> = {
  sent: 'success',
  pending: 'info',
  failed: 'destructive',
  skipped: 'outline',
}

export function CampaignRecipientsSheet(props: {
  campaign?: UserCampaign
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<'' | CampaignRecipientStatus>('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const debouncedKeyword = useDebounce(keyword, 300)
  const campaignId = props.campaign?.id ?? 0

  useEffect(() => {
    setStatus('')
    setKeyword('')
    setPage(1)
  }, [campaignId])

  const recipientsQuery = useQuery({
    queryKey: [
      'user-ops',
      'campaign-recipients',
      campaignId,
      status,
      debouncedKeyword,
      page,
    ],
    queryFn: () =>
      listCampaignRecipients(campaignId, {
        status,
        keyword: debouncedKeyword,
        p: page,
        page_size: PAGE_SIZE,
      }),
    enabled: campaignId > 0,
    select: (res) => (res.success ? res.data : undefined),
    refetchInterval: props.campaign?.status === 'running' ? 10_000 : false,
  })

  const data = recipientsQuery.data
  const counts = data?.counts ?? {}
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Sheet open={Boolean(props.campaign)} onOpenChange={props.onOpenChange}>
      <SheetContent className='w-full gap-0 sm:max-w-xl'>
        <SheetHeader>
          <SheetTitle className='truncate'>{props.campaign?.name}</SheetTitle>
          <SheetDescription>
            {t('Delivery result per recipient')}
          </SheetDescription>
        </SheetHeader>
        <div className='flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4'>
          <Tabs
            value={status}
            onValueChange={(value) => {
              setStatus(value as '' | CampaignRecipientStatus)
              setPage(1)
            }}
          >
            <TabsList className='max-w-full'>
              {RECIPIENT_STATUS.map((option) => (
                <TabsTrigger
                  key={option.value}
                  value={option.value}
                  className='px-2 text-xs whitespace-nowrap'
                >
                  {t(option.labelKey)}
                  <span className='text-muted-foreground tabular-nums'>
                    {formatNumber(
                      option.value ? (counts[option.value] ?? 0) : total
                    )}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Input
            value={keyword}
            placeholder={t('Search email')}
            onChange={(event) => {
              setKeyword(event.target.value)
              setPage(1)
            }}
          />
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <ul className='divide-border divide-y text-xs'>
              {data?.items.map((recipient) => (
                <li key={recipient.id} className='flex items-start gap-3 py-2'>
                  <div className='min-w-0 flex-1'>
                    <div className='truncate font-medium'>
                      {recipient.email}
                    </div>
                    <div className='text-muted-foreground truncate'>
                      {[
                        recipient.name,
                        recipient.locale.toUpperCase(),
                        recipient.attempts > 0
                          ? t('Attempts: {{count}}', {
                              count: recipient.attempts,
                            })
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {recipient.error && (
                      <div className='text-destructive mt-0.5 break-words'>
                        {recipient.error}
                      </div>
                    )}
                  </div>
                  <div className='flex shrink-0 flex-col items-end gap-1'>
                    <Badge variant={RECIPIENT_VARIANT[recipient.status]}>
                      {t(
                        RECIPIENT_STATUS.find(
                          (option) => option.value === recipient.status
                        )?.labelKey ?? recipient.status
                      )}
                    </Badge>
                    {recipient.sent_at > 0 && (
                      <span className='text-muted-foreground whitespace-nowrap'>
                        {formatTimestamp(recipient.sent_at)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!recipientsQuery.isLoading && data?.items.length === 0 && (
              <p className='text-muted-foreground py-8 text-center text-xs'>
                {t('No recipients match.')}
              </p>
            )}
          </div>
          {pages > 1 && (
            <div className='flex items-center justify-between gap-2 text-xs'>
              <Button
                variant='outline'
                size='sm'
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t('Previous')}
              </Button>
              <span className='text-muted-foreground tabular-nums'>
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
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
