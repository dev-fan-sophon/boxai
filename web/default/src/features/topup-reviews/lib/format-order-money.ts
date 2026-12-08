import type { TopupRecord } from '@/features/billing/types'
import { formatCurrencyUSD, formatNumber } from '@/lib/format'

export function formatOrderMoney(order: TopupRecord): string {
  const rec = order as TopupRecord & {
    face_currency?: string
    face_amount_minor?: number
    amount_unit?: string
  }
  if (
    rec.face_currency?.toUpperCase() === 'VND' &&
    rec.face_amount_minor &&
    rec.face_amount_minor > 0
  ) {
    const vndLabel = `${formatNumber(rec.face_amount_minor)} ₫`
    if (rec.amount_unit === 'usd_cent' && rec.amount > 0) {
      return `${vndLabel} (${formatCurrencyUSD(rec.amount / 100)})`
    }
    return vndLabel
  }
  return formatCurrencyUSD(order.money)
}
