import { beforeEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { resolveCustomAmountMinProps } from './custom-amount'

const BASE_TEST_CURRENCY = {
  ...DEFAULT_CURRENCY_CONFIG,
  quotaPerUnit: 500000,
  usdExchangeRate: 1,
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
        usdExchangeRate: 25000,
      },
    })

    const local = resolveCustomAmountMinProps({
      effectiveMin: 50000,
      customUnit: 'local',
    })
    expect(local.min).toBe(50000)
    expect(local.placeholderAmount).toContain('50')
    expect(local.placeholderAmount).not.toContain('1.250')
    expect(local.placeholderAmount).not.toContain('1,250')

    const usd = resolveCustomAmountMinProps({
      effectiveMin: 50000,
      customUnit: 'usd',
    })
    expect(usd.min).toBe(2)
    expect(usd.placeholderAmount).toBe('$2')
  })
})
