import {
  convertLocalAmountToUsd,
  formatLocalCurrencyAmount,
  formatUSDAmount,
} from '@/lib/currency'

export type CustomAmountUnit = 'local' | 'usd'

const LOCAL_AMOUNT_FORMAT = {
  abbreviate: false,
} as const

const USD_AMOUNT_FORMAT = {
  digitsLarge: 2,
  digitsSmall: 2,
  abbreviate: false,
} as const

export function roundUsdCents(amountUsd: number): number {
  return Math.round(amountUsd * 100) / 100
}

// Top-up amounts are denominated in VND, the payment currency.

export function formatPresetCredit(amount: number): string {
  return formatLocalCurrencyAmount(amount, LOCAL_AMOUNT_FORMAT)
}

export function formatPresetUsd(amount: number): string {
  return formatUSDAmount(convertLocalAmountToUsd(amount), USD_AMOUNT_FORMAT)
}

/**
 * Resolve HTML `min` and localized placeholder text for the custom top-up
 * input. `effectiveMin` is in VND; the USD unit converts it.
 */
export function resolveCustomAmountMinProps(params: {
  effectiveMin: number
  customUnit: CustomAmountUnit
}): { min: number; placeholderAmount: string } {
  const { effectiveMin, customUnit } = params
  if (customUnit === 'local') {
    return {
      min: effectiveMin,
      placeholderAmount: formatPresetCredit(effectiveMin),
    }
  }
  return {
    min: roundUsdCents(convertLocalAmountToUsd(effectiveMin) ?? 0),
    placeholderAmount: formatPresetUsd(effectiveMin),
  }
}
