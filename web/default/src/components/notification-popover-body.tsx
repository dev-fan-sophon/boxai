import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Bell } from '@/components/icons'
import { RichContent } from '@/components/rich-content'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import type { SystemNotice } from '@/lib/api'
import { formatDateTimeObject } from '@/lib/time'

export interface NotificationPopoverBodyProps {
  notices: SystemNotice[]
  loading: boolean
  onClose: () => void
}

/**
 * Get relative time string from a date
 */
function getRelativeTime(publishDate: string | Date, t: TFunction): string {
  if (!publishDate) return ''

  const now = new Date()
  const pubDate = new Date(publishDate)

  // If invalid date, return original string
  if (Number.isNaN(pubDate.getTime())) {
    return typeof publishDate === 'string' ? publishDate : ''
  }

  const diffMs = now.getTime() - pubDate.getTime()
  const diffSeconds = Math.floor(diffMs / 1000)
  const diffMinutes = Math.floor(diffSeconds / 60)
  const diffHours = Math.floor(diffMinutes / 60)
  const diffDays = Math.floor(diffHours / 24)
  const diffWeeks = Math.floor(diffDays / 7)
  const diffMonths = Math.floor(diffDays / 30)
  const diffYears = Math.floor(diffDays / 365)

  // If future time, show specific date
  if (diffMs < 0) return formatDateTimeObject(pubDate)

  // Return relative time based on difference
  if (diffSeconds < 60) return t('Just now')
  if (diffMinutes < 60) {
    return diffMinutes === 1
      ? t('1 minute ago')
      : t('{{count}} minutes ago', { count: diffMinutes })
  }
  if (diffHours < 24) {
    return diffHours === 1
      ? t('1 hour ago')
      : t('{{count}} hours ago', { count: diffHours })
  }
  if (diffDays < 7) {
    return diffDays === 1
      ? t('1 day ago')
      : t('{{count}} days ago', { count: diffDays })
  }
  if (diffWeeks < 4) {
    return diffWeeks === 1
      ? t('1 week ago')
      : t('{{count}} weeks ago', { count: diffWeeks })
  }
  if (diffMonths < 12) {
    return diffMonths === 1
      ? t('1 month ago')
      : t('{{count}} months ago', { count: diffMonths })
  }
  if (diffYears < 2) return t('1 year ago')

  // Over 2 years, show specific date
  return formatDateTimeObject(pubDate)
}

/**
 * Published notices, newest first, each with its publish time. Shared by the
 * notice tab and the unread-notice dialog shown on arrival.
 */
export function NoticeList(props: { notices: SystemNotice[] }) {
  const { t } = useTranslation()
  return (
    <div className='flex flex-col'>
      {props.notices.map((notice, idx) => {
        const publishDate = new Date(notice.created_at * 1000)
        return (
          <div key={notice.id}>
            <div className='flex flex-col gap-2 py-3'>
              <div className='text-sm'>
                <RichContent breaks content={notice.content} />
              </div>
              <div className='text-muted-foreground text-xs'>
                {getRelativeTime(publishDate, t)} •{' '}
                {formatDateTimeObject(publishDate)}
              </div>
            </div>
            {idx < props.notices.length - 1 ? <Separator /> : null}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Notice tab content
 */
function NoticeContent({
  notices,
  loading,
  t,
}: {
  notices: SystemNotice[]
  loading: boolean
  t: TFunction
}) {
  if (loading) {
    return (
      <EmptyState
        bordered={false}
        className='min-h-48 p-4'
        icon={Bell}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  }

  if (notices.length === 0) {
    return (
      <EmptyState
        bordered={false}
        className='min-h-48 p-4'
        icon={Bell}
        title={t('No announcements at this time')}
      />
    )
  }

  return (
    <ScrollArea className='h-[min(52vh,28rem)] pr-3'>
      <NoticeList notices={notices} />
    </ScrollArea>
  )
}

/**
 * Notice list of the notification popover. `NotificationPopover` loads it on
 * demand so the markdown, sanitizer and KaTeX stack stays out of the header's
 * first paint.
 */
export function NotificationPopoverBody(props: NotificationPopoverBodyProps) {
  const { t } = useTranslation()
  return (
    <>
      <NoticeContent notices={props.notices} loading={props.loading} t={t} />

      <div className='flex justify-end'>
        <Button size='sm' onClick={props.onClose}>
          {t('Close')}
        </Button>
      </div>
    </>
  )
}
