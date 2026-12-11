import { beforeEach, describe, expect, it } from 'vitest'

import { useDisplayCurrencyStore } from '@/stores/display-currency-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  convertLocalAmountToUsd,
  convertUsdToLocalAmount,
  formatCurrencyFromUSD,
  formatQuotaWithCurrency,
  formatUSDAmount,
} from './currency'

const plain = { abbreviate: false, locale: 'en-US' } as const

describe('display currency', () => {
  beforeEach(() => {
    useSystemConfigStore.getState().setConfig({
      currency: { quotaPerUnit: 500000, usdExchangeRate: 26000 },
    })
    useDisplayCurrencyStore.setState({ currency: 'VND' })
  })

  it('shows USD amounts in whole dong at the site rate by default', () => {
    expect(formatCurrencyFromUSD(1.5, plain)).toBe('₫39,000')
    expect(formatQuotaWithCurrency(250000, plain)).toBe('₫13,000')
  })

  it('shows the same amounts in USD after switching', () => {
    useDisplayCurrencyStore.setState({ currency: 'USD' })
    expect(formatCurrencyFromUSD(1.5, plain)).toBe('$1.5')
    expect(formatQuotaWithCurrency(250000, plain)).toBe('$0.5')
  })

  it('keeps payment conversion in VND whatever the viewer reads', () => {
    useDisplayCurrencyStore.setState({ currency: 'USD' })
    expect(convertUsdToLocalAmount(2)).toBe(52000)
    expect(convertLocalAmountToUsd(52000)).toBe(2)
    expect(formatUSDAmount(2, plain)).toBe('$2')
  })
})
