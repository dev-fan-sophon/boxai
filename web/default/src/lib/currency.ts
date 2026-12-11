/**
 * Currency formatting.
 *
 * The system stores money in USD. There is one display mechanism: each viewer
 * reads amounts in VND (the default) or USD, converted at the site's current
 * exchange rate (`usd_exchange_rate`, VND per 1 USD). The choice lives in
 * `useDisplayCurrencyStore`.
 *
 * Payments are always made in VND, whatever the viewer reads amounts in, so
 * the payment helpers (`formatLocalCurrencyAmount`, `convertUsdToLocalAmount`,
 * `convertLocalAmountToUsd`) always use VND.
 *
 * | Value                         | Function                     |
 * |-------------------------------|------------------------------|
 * | USD amount (balance, price)   | `formatCurrencyFromUSD()`    |
 * | Raw quota units               | `formatQuotaWithCurrency()`  |
 * | Amount already in VND         | `formatLocalCurrencyAmount()`|
 * | Canonical USD next to VND     | `formatUSDAmount()`          |
 */
import { getCurrentIntlLocale } from '@/i18n/languages'
import {
  useDisplayCurrencyStore,
  type DisplayCurrency,
} from '@/stores/display-currency-store'
import {
  useSystemConfigStore,
  DEFAULT_CURRENCY_CONFIG,
  type CurrencyConfig,
} from '@/stores/system-config-store'

export type { DisplayCurrency }

export interface CurrencyFormatOptions {
  /** Fraction digits to use when |value| >= 1 */
  digitsLarge?: number
  /** Fraction digits to use when |value| < 1 */
  digitsSmall?: number
  /** Whether to abbreviate thousands with k suffix */
  abbreviate?: boolean
  /** Minimal absolute value to display when rounding would produce zero */
  minimumNonZero?: number
  /**
   * Use locale-aware compact notation for large values (e.g. "$28万" in zh,
   * "$280K" in en). The currency symbol is preserved.
   */
  compact?: boolean
  /** Whether to include the currency symbol. */
  showSymbol?: boolean
  /** Locale used for number formatting (defaults to the selected UI language) */
  locale?: Intl.LocalesArgument | undefined
}

type ResolvedCurrencyFormatOptions = Omit<
  Required<CurrencyFormatOptions>,
  'locale'
> & {
  locale: Intl.LocalesArgument | undefined
}

export type CurrencyMeta = {
  symbol: string
  currencyCode: DisplayCurrency
  /** Units of this currency per 1 USD */
  exchangeRate: number
}

const DEFAULT_FORMAT_OPTIONS: ResolvedCurrencyFormatOptions = {
  digitsLarge: 2,
  digitsSmall: 4,
  abbreviate: true,
  minimumNonZero: 0,
  compact: false,
  showSymbol: true,
  locale: undefined,
}

function getConfig(): CurrencyConfig {
  const currency = useSystemConfigStore.getState().config?.currency
  return {
    quotaPerUnit:
      currency?.quotaPerUnit && currency.quotaPerUnit > 0
        ? currency.quotaPerUnit
        : DEFAULT_CURRENCY_CONFIG.quotaPerUnit,
    usdExchangeRate:
      currency?.usdExchangeRate && currency.usdExchangeRate > 0
        ? currency.usdExchangeRate
        : DEFAULT_CURRENCY_CONFIG.usdExchangeRate,
  }
}

function currencyMeta(
  code: DisplayCurrency,
  config: CurrencyConfig
): CurrencyMeta {
  return code === 'USD'
    ? { symbol: '$', currencyCode: 'USD', exchangeRate: 1 }
    : { symbol: '₫', currencyCode: 'VND', exchangeRate: config.usdExchangeRate }
}

function mergeOptions(
  options?: CurrencyFormatOptions
): ResolvedCurrencyFormatOptions {
  return {
    ...DEFAULT_FORMAT_OPTIONS,
    ...Object.fromEntries(
      Object.entries(options ?? {}).filter(([, value]) => value !== undefined)
    ),
    locale: options?.locale ?? getCurrentIntlLocale(),
  }
}

function adjustForMinimum(
  value: number,
  digits: number,
  minimumNonZero: number
): number {
  if (value === 0) return value
  const threshold = minimumNonZero > 0 ? minimumNonZero : Math.pow(10, -digits)
  const abs = Math.abs(value)
  if (abs > 0 && abs < threshold) {
    return value > 0 ? threshold : -threshold
  }
  return value
}

function formatCurrencyValue(
  value: number,
  options: ResolvedCurrencyFormatOptions,
  meta: CurrencyMeta
): string {
  const digits =
    Math.abs(value) >= 1 ? options.digitsLarge : options.digitsSmall
  const adjustedValue = adjustForMinimum(value, digits, options.minimumNonZero)
  // Whole dong once the amount reaches 1 ₫.
  let maximumFractionDigits = digits
  if (meta.currencyCode === 'VND' && Math.abs(adjustedValue) >= 1) {
    maximumFractionDigits = 0
  }
  if (options.compact) maximumFractionDigits = 1
  return new Intl.NumberFormat(options.locale, {
    ...(options.showSymbol
      ? {
          style: 'currency',
          currency: meta.currencyCode,
          currencyDisplay: 'narrowSymbol',
        }
      : {}),
    notation: options.compact ? 'compact' : 'standard',
    minimumFractionDigits: 0,
    maximumFractionDigits,
  }).format(adjustedValue)
}

/** The viewer's display currency and the site exchange rate. */
export function getCurrencyDisplay(): {
  config: CurrencyConfig
  meta: CurrencyMeta
} {
  const config = getConfig()
  return {
    config,
    meta: currencyMeta(useDisplayCurrencyStore.getState().currency, config),
  }
}

/** Format a USD amount in the viewer's display currency. */
export function formatCurrencyFromUSD(
  amountUSD: number | null | undefined,
  options?: CurrencyFormatOptions
): string {
  if (amountUSD == null || Number.isNaN(amountUSD)) return '-'
  const { meta } = getCurrencyDisplay()
  return formatCurrencyValue(
    amountUSD * meta.exchangeRate,
    mergeOptions(options),
    meta
  )
}

/** Format raw quota units in the viewer's display currency. */
export function formatQuotaWithCurrency(
  quota: number | null | undefined,
  options?: CurrencyFormatOptions
): string {
  if (quota == null || Number.isNaN(quota)) return '-'
  return formatCurrencyFromUSD(quota / getConfig().quotaPerUnit, options)
}

/** The viewer's display currency code, for labels such as "Amount (VND)". */
export function getCurrencyLabel(): DisplayCurrency {
  return useDisplayCurrencyStore.getState().currency
}

/** Format an amount that is already in VND, the payment currency. */
export function formatLocalCurrencyAmount(
  amount: number | null | undefined,
  options?: CurrencyFormatOptions
): string {
  if (amount == null || Number.isNaN(amount)) return '-'
  return formatCurrencyValue(
    amount,
    mergeOptions(options),
    currencyMeta('VND', getConfig())
  )
}

/** Format a USD amount as USD, whatever the viewer's display currency. */
export function formatUSDAmount(
  amountUSD: number | null | undefined,
  options?: CurrencyFormatOptions
): string {
  if (amountUSD == null || Number.isNaN(amountUSD)) return '-'
  return formatCurrencyValue(
    amountUSD,
    mergeOptions(options),
    currencyMeta('USD', getConfig())
  )
}

/** Convert a USD amount into VND, the payment currency. */
export function convertUsdToLocalAmount(
  amountUSD: number | null | undefined
): number | null {
  if (amountUSD == null || Number.isNaN(amountUSD)) return null
  return amountUSD * getConfig().usdExchangeRate
}

/** Convert a VND amount back into USD. */
export function convertLocalAmountToUsd(
  localAmount: number | null | undefined
): number | null {
  if (localAmount == null || Number.isNaN(localAmount)) return null
  return localAmount / getConfig().usdExchangeRate
}
