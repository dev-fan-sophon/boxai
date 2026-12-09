import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { formatTimestampToDate } from '@/lib/format'

import { getRequestAttempts } from '../../api'
import type { UsageLog } from '../../data/schema'
import {
  buildTroubleshootingSummary,
  formatAttemptLine,
} from '../../lib/troubleshooting'
import type { LogOtherData } from '../../types'
import { useUsageLogsContext } from '../usage-logs-provider'

/**
 * Admin-only troubleshooting block of the log details: the request's upstream
 * route chain plus shortcuts to related views.
 */
export function RequestTroubleshooting(props: {
  log: UsageLog
  other: LogOtherData | null
  onNavigate: () => void
}) {
  const { t } = useTranslation()
  const { navigateLogs, searchParams } = useUsageLogsContext()
  const requestId = props.log.request_id

  const attemptsQuery = useQuery({
    queryKey: ['usage-logs', 'request-attempts', requestId],
    queryFn: () => getRequestAttempts(requestId),
    enabled: !!requestId,
    staleTime: 60_000,
  })
  const attempts = attemptsQuery.data ?? []
  const channelNames: Record<number, string> = props.log.channel_name
    ? { [props.log.channel]: props.log.channel_name }
    : {}

  const filterLogs = (search: { userId?: string; tokenId?: string }) => {
    navigateLogs({
      section: 'common',
      search: {
        type: searchParams.type,
        startTime: searchParams.startTime,
        endTime: searchParams.endTime,
        ...search,
        page: 1,
      },
    })
    props.onNavigate()
  }

  const handleCopySummary = async () => {
    const summary = buildTroubleshootingSummary({
      log: props.log,
      other: props.other,
      attempts,
      time: formatTimestampToDate(props.log.created_at),
      t,
    })
    if (await copyToClipboard(summary)) {
      toast.success(t('Troubleshooting summary copied'))
    } else {
      toast.error(t('Copy failed'))
    }
  }

  let routeChain: React.ReactNode
  if (!requestId) {
    routeChain = (
      <p className='text-muted-foreground text-xs'>
        {t('This log has no request ID')}
      </p>
    )
  } else if (attemptsQuery.isLoading) {
    routeChain = (
      <p className='text-muted-foreground text-xs'>{t('Loading...')}</p>
    )
  } else if (attemptsQuery.isError) {
    routeChain = (
      <p className='text-destructive text-xs'>
        {t('Failed to load route chain')}
      </p>
    )
  } else if (attempts.length === 0) {
    routeChain = (
      <p className='text-muted-foreground text-xs'>
        {t('No attempts recorded (kept for 14 days)')}
      </p>
    )
  } else {
    routeChain = (
      <ol className='space-y-1'>
        {attempts.map((attempt) => (
          <li
            key={attempt.id}
            className='flex min-w-0 items-start gap-2 font-mono text-xs'
          >
            <StatusBadge
              label={attempt.success ? t('Success') : t('Failed')}
              variant={attempt.success ? 'green' : 'red'}
              size='sm'
              copyable={false}
              className='shrink-0'
            />
            <span className='min-w-0 break-words'>
              {formatAttemptLine(attempt, channelNames, t)}
            </span>
          </li>
        ))}
      </ol>
    )
  }

  return (
    <div className='min-w-0 space-y-1.5'>
      <Label className='text-xs font-semibold'>{t('Route chain')}</Label>
      <div className='bg-muted/30 min-w-0 space-y-2 overflow-hidden rounded-md border p-2.5 max-sm:p-2'>
        {routeChain}
      </div>
      <div className='flex flex-wrap gap-1.5'>
        {props.log.user_id > 0 && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => filterLogs({ userId: String(props.log.user_id) })}
          >
            {t('Filter by this user')}
          </Button>
        )}
        {props.log.token_id > 0 && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => filterLogs({ tokenId: String(props.log.token_id) })}
          >
            {t('Filter by this token')}
          </Button>
        )}
        {props.log.user_id > 0 && (
          <Button
            variant='outline'
            size='sm'
            render={
              <Link
                to='/users/$section'
                params={{ section: 'directory' }}
                search={{
                  filter: props.log.username,
                  profile: props.log.user_id,
                }}
              />
            }
          >
            {t('Open user profile')}
          </Button>
        )}
        {props.log.channel > 0 && (
          <Button
            variant='outline'
            size='sm'
            render={
              <Link
                to='/admin/monitor/$section'
                params={{ section: 'channels' }}
                search={{ channel: props.log.channel }}
              />
            }
          >
            {t('Open channel monitor')}
          </Button>
        )}
        <Button variant='outline' size='sm' onClick={handleCopySummary}>
          {t('Copy troubleshooting summary')}
        </Button>
      </div>
    </div>
  )
}
