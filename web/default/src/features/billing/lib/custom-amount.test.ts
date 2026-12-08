import { beforeEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { resolveCustomAmountMinProps } from './custom-amount'

const BASE_TEST_CURRENCY = {
  ...DEFAULT_CURRENCY_CONFIG,
  quotaPerUnit: 500000,
  displayInCurrency: true,
  quotaDisplayType: 'USD' as const,
  usdExchangeRate: 1,
  customCurrencySymbol: '¤',
  customCurrencyExchangeRate: 1,
}

describe('resolveCustomAmountMinProps', () => {
  beforeEach(() => {
    useSystemConfigStore.getState().setConfig({
      currency: BASE_TEST_CURRENCY,
    })
  })

  it('keeps VND minimums in VND for local unit and converts once to USD', () => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...BASE_TEST_CURRENCY,
        quotaDisplayType: 'VND',
        usdExchangeRate: 25000,
      },
    })

    const local = resolveCustomAmountMinProps({
      effectiveMin: 50000,
      showUsdUnit: true,
      customUnit: 'local',
    })
    expect(local.min).toBe(50000)
    expect(local.placeholderAmount).toContain('50')
    expect(local.placeholderAmount).not.toContain('1.250')
    expect(local.placeholderAmount).not.toContain('1,250')

    const usd = resolveCustomAmountMinProps({
      effectiveMin: 50000,
      showUsdUnit: true,
      customUnit: 'usd',
    })
    expect(usd.min).toBe(2)
    expect(usd.placeholderAmount).toBe('$2')
  })

  it('keeps USD minimums unscaled and converts USD to non-VND local currency', () => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...BASE_TEST_CURRENCY,
        quotaDisplayType: 'USD',
        usdExchangeRate: 1,
      },
    })

    const usdOnly = resolveCustomAmountMinProps({
      effectiveMin: 5,
      showUsdUnit: false,
      customUnit: 'local',
    })
    expect(usdOnly.min).toBe(5)
    expect(usdOnly.placeholderAmount).toBe('$5')

    useSystemConfigStore.getState().setConfig({
      currency: {
        ...BASE_TEST_CURRENCY,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: 'EUR ',
        customCurrencyExchangeRate: 0.9,
      },
    })

    const eurLocal = resolveCustomAmountMinProps({
      effectiveMin: 10,
      showUsdUnit: true,
      customUnit: 'local',
    })
    expect(eurLocal.min).toBe(9)
    expect(eurLocal.placeholderAmount).toContain('9')
  })
})
