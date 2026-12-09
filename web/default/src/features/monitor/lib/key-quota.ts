import type { StatusVariant } from '@/components/status-badge'
import { getCurrentIntlLocale } from '@/i18n/languages'

/** Upstream quota meter names reported by the backend, mapped to i18n keys. */
export const KEY_QUOTA_METER_KEYS: Record<string, string> = {
  five_hour: '5-hour',
  weekly: 'Weekly',
  monthly: 'Monthly',
  session: 'Session',
  included: 'Included',
}

/** Account balance names reported by the backend, mapped to i18n keys. */
export const KEY_QUOTA_BALANCE_KEYS: Record<string, string> = {
  included: 'Included',
  purchased: 'Purchased',
  credit: 'Credit',
}

/** States of a key's last quota read, mapped to i18n keys. */
export const KEY_QUOTA_STATE_KEYS: Record<string, string> = {
  no_subscription: 'No subscription',
  invalid_key: 'Key rejected',
  rate_limited: 'Quota check rate limited',
  error: 'Quota check failed',
}

/**
 * Colour of a quota meter: red once it is used up, amber from 80% used,
 * otherwise quiet.
 */
export function keyQuotaVariant(meter: {
  used_percent: number
  limited: boolean
}): StatusVariant {
  if (meter.limited || meter.used_percent >= 100) return 'danger'
  if (meter.used_percent >= 80) return 'warning'
  return 'neutral'
}

/** Formats a quota percentage without trailing decimals: `12%`, `0.5%`. */
export function formatQuotaPercent(value: number): string {
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded}%`
}

/** Formats US dollars for a balance: `$12.50`, or four decimals below a cent. */
export function formatQuotaUSD(amount: number, locale?: string): string {
  const digits = amount !== 0 && Math.abs(amount) < 0.01 ? 4 : 2
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(amount)
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
]

/** `in 3 hours` style text for a future unix-seconds time. */
export function formatQuotaReset(resetsAt: number, nowMs = Date.now()) {
  const seconds = resetsAt - nowMs / 1000
  const format = new Intl.RelativeTimeFormat(getCurrentIntlLocale(), {
    numeric: 'auto',
    style: 'narrow',
  })
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) {
      return format.format(Math.round(seconds / size), unit)
    }
  }
  return format.format(Math.round(seconds), 'second')
}
