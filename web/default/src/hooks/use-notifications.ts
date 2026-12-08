import { useQuery } from '@tanstack/react-query'
import { useState, useMemo } from 'react'

import { getNotices, type SystemNotice } from '@/lib/api'
import { useNotificationStore } from '@/stores/notification-store'

/**
 * Published system notices with their unread state. Notices are the site's
 * only announcement mechanism: unread ones pop up on arrival and all of them
 * are listed in the bell popover.
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)

  const {
    data: noticesResponse,
    isLoading: loading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notices'],
    queryFn: getNotices,
    staleTime: 1000 * 60 * 5, // 5 minutes
    refetchInterval: 1000 * 60 * 5,
  })

  const { lastReadNotice, readNoticeIds, markNoticesRead } =
    useNotificationStore()

  const notices: SystemNotice[] = useMemo(
    () => (noticesResponse?.success ? (noticesResponse.data ?? []) : []),
    [noticesResponse]
  )

  // A notice read before notices had ids is matched by its content once.
  const unreadNotices = useMemo(
    () =>
      notices.filter(
        (notice) =>
          !readNoticeIds.includes(notice.id) &&
          notice.content.trim() !== lastReadNotice
      ),
    [notices, readNoticeIds, lastReadNotice]
  )

  const markAllNoticesRead = () => {
    if (notices.length > 0) {
      markNoticesRead(notices.map((notice) => notice.id))
    }
  }

  // Opening the popover marks every listed notice read.
  const handlePopoverOpenChange = (open: boolean) => {
    if (open) markAllNoticesRead()
    setPopoverOpen(open)
  }

  return {
    notices,
    unreadNotices,
    loading,
    unreadCount: unreadNotices.length,
    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,
    closePopover: () => setPopoverOpen(false),
    markAllNoticesRead,
    refetchNotice,
  }
}
