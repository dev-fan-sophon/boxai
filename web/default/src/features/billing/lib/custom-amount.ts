import {
  convertUsdToLocalAmount,
  formatCurrencyFromUSD,
  formatLocalCurrencyAmount,
  formatUSDAmount,
  getCurrencyDisplay,
  isCurrencyDisplayEnabled,
} from '@/lib/currency'
import { formatNumber } from '@/lib/format'

export type CustomAmountUnit = 'local' | 'usd'

export const LOCAL_AMOUNT_FORMAT = {
  abbreviate: false,
} as const

export const USD_AMOUNT_FORMAT = {
  digitsLarge: 2,
  digitsSmall: 2,
  abbreviate: false,
} as const

export function roundUsdCents(amountUsd: number): number {
  return Math.round(amountUsd * 100) / 100
}

export function formatPresetCredit(amount: number): string {
  if (!isCurrencyDisplayEnabled()) {
    return formatNumber(amount)
  }
  const { meta } = getCurrencyDisplay()
  if (meta.kind === 'currency' && meta.currencyCode === 'VND') {
    return formatLocalCurrencyAmount(amount, LOCAL_AMOUNT_FORMAT)
  }
  return formatCurrencyFromUSD(amount, LOCAL_AMOUNT_FORMAT)
}

export function formatPresetUsd(amount: number): string {
  const { meta } = getCurrencyDisplay()
  if (meta.kind === 'currency' && meta.currencyCode === 'VND') {
    const usd = meta.exchangeRate > 0 ? amount / meta.exchangeRate : amount
    return formatUSDAmount(usd, USD_AMOUNT_FORMAT)
  }
  return formatUSDAmount(amount, USD_AMOUNT_FORMAT)
}

/**
 * Resolve HTML `min` and localized placeholder text for the custom top-up input.
 * VND sites treat `effectiveMin` as already denominated in VND; non-VND sites
 * store `effectiveMin` in system USD and convert when `local` unit is selected.
 */
export function resolveCustomAmountMinProps(params: {
  effectiveMin: number
  showUsdUnit: boolean
  customUnit: CustomAmountUnit
}): { min: number; placeholderAmount: string } {
  const { effectiveMin, showUsdUnit, customUnit } = params
  const { meta } = getCurrencyDisplay()

  if (meta.kind === 'currency' && meta.currencyCode === 'VND') {
    if (!showUsdUnit || customUnit === 'local') {
      return {
        min: effectiveMin,
        placeholderAmount: formatPresetCredit(effectiveMin),
      }
    }
    const minUsd =
      meta.exchangeRate > 0 ? effectiveMin / meta.exchangeRate : effectiveMin
    return {
      min: roundUsdCents(minUsd),
      placeholderAmount: formatPresetUsd(effectiveMin),
    }
  }

  if (showUsdUnit && customUnit === 'local') {
    return {
      min: convertUsdToLocalAmount(effectiveMin) ?? effectiveMin,
      placeholderAmount: formatCurrencyFromUSD(
        effectiveMin,
        LOCAL_AMOUNT_FORMAT
      ),
    }
  }

  return {
    min: effectiveMin,
    placeholderAmount: formatUSDAmount(effectiveMin, USD_AMOUNT_FORMAT),
  }
}
