import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface NotificationState {
  // Legacy: last read single Notice content, from before notices had ids
  lastReadNotice: string
  // Ids of published notices the user has seen
  readNoticeIds: number[]
  // Timestamp of last "Close Today" action
  closedUntilDate: string | null
  // Day (toDateString) the low-balance warning was last shown
  lowBalanceWarnedOn: string | null

  // Actions
  markNoticesRead: (ids: number[]) => void
  setClosedUntilDate: (date: string | null) => void
  setLowBalanceWarnedOn: (date: string) => void
  isNoticeClosed: () => boolean
}

// Keep the read list bounded; the server only ever returns the newest notices.
const MAX_READ_NOTICE_IDS = 200

/**
 * Notification store for tracking read status of system notices
 * Persists to localStorage to maintain state across sessions
 */
export const useNotificationStore = create<NotificationState>()(
  persist(
    (set, get) => ({
      lastReadNotice: '',
      readNoticeIds: [],
      closedUntilDate: null,
      lowBalanceWarnedOn: null,

      markNoticesRead: (ids: number[]) => {
        set((state) => ({
          readNoticeIds: [...new Set([...state.readNoticeIds, ...ids])].slice(
            -MAX_READ_NOTICE_IDS
          ),
        }))
      },

      setClosedUntilDate: (date: string | null) => {
        set({ closedUntilDate: date })
      },

      setLowBalanceWarnedOn: (date: string) => {
        set({ lowBalanceWarnedOn: date })
      },

      isNoticeClosed: () => {
        const { closedUntilDate } = get()
        if (!closedUntilDate) return false

        const today = new Date().toDateString()
        return closedUntilDate === today
      },
    }),
    {
      name: 'notification-storage',
      partialize: (state) => ({
        lastReadNotice: state.lastReadNotice,
        readNoticeIds: state.readNoticeIds,
        closedUntilDate: state.closedUntilDate,
        lowBalanceWarnedOn: state.lowBalanceWarnedOn,
      }),
    }
  )
)
