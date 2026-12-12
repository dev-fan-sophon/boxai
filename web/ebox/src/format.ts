import i18n from './i18n'

/**
 * Dates, times, and amounts in the reader's language, not the browser's:
 * a Vietnamese reader sees 12/12/2026 and 4.028.400.
 */
const locale = () => i18n.language || 'en'

/** A calendar day stored as YYYY-MM-DD, such as a due date. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  if (!year || !month || !date) return day
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString(locale(), { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
}

/** A moment, such as when something happened. */
export function formatTime(ms: number): string {
  return new Date(ms).toLocaleString(locale(), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(locale(), { year: 'numeric', month: '2-digit', day: '2-digit' })
}

export const formatAmount = (value: number) => value.toLocaleString(locale())
