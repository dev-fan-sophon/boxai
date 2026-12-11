import { describe, expect, it } from 'vitest'

import type { PricingModel } from '../types'
import {
  formatSavings,
  getBlendedPrice,
  getExampleConversationCost,
  getOfficialLongContextRows,
  getPriceRows,
  getRequestUnit,
  requestUnitLabelKey,
  shareOfOfficial,
} from './price'

function model(overrides: Partial<PricingModel>): PricingModel {
  return {
    id: 1,
    model_name: 'test-model',
    enable_groups: ['default'],
    billing_mode: 'per_token',
    input_price: null,
    output_price: null,
    cache_read_price: null,
    cache_write_price: null,
    image_input_price: null,
    audio_input_price: null,
    audio_output_price: null,
    request_price: null,
    billing_expr: '',
    ...overrides,
  }
}

const TIERED_EXPR =
  '(len <= 272000 ? tier("standard", p * 1.5 + c * 7.5 + cr * 0.15) : tier("long_context", p * 3 + c * 11.25 + cr * 0.3)) * (param("service_tier") == "priority" ? 2 : 1)'

describe('getBlendedPrice', () => {
  it.each([
    [
      'per-token: 3 × input + output',
      model({ input_price: 1, output_price: 4 }),
      7,
    ],
    [
      'per-request: the request price',
      model({ billing_mode: 'per_request', request_price: 0.04 }),
      0.04,
    ],
    [
      'tiered: the cheapest tier',
      model({ billing_mode: 'tiered', billing_expr: TIERED_EXPR }),
      3 * 1.5 + 7.5,
    ],
    ['per-token without prices: null', model({}), null],
    [
      'tiered with an unparseable expression: null',
      model({ billing_mode: 'tiered', billing_expr: 'p * param("x")' }),
      null,
    ],
  ])('%s', (_name, input, expected) => {
    expect(getBlendedPrice(input)).toBe(expected)
  })
})

describe('request price unit', () => {
  it.each([
    ['grok-imagine-video-1.5', 'second'],
    ['dreamina-seedance-2-5', 'second'],
    ['video-ray', 'second'],
    ['minimax-h3-base-quality', 'second'],
    ['JL-minimax-video-h3-2k', 'request'],
    ['gpt-image-2', 'request'],
  ] as const)('%s is charged per %s', (name, unit) => {
    expect(
      getRequestUnit(model({ model_name: name, billing_mode: 'per_request' }))
    ).toBe(unit)
  })

  it('takes the official unit for models not billed per second', () => {
    const video = model({
      model_name: 'some-video',
      billing_mode: 'per_request',
      official: { request_price: 0.1, request_unit: 'second' },
    })
    expect(getRequestUnit(video)).toBe('second')
  })

  it('charges image-only output per image', () => {
    const image = model({
      billing_mode: 'per_request',
      output_modalities: ['image'],
    })
    expect(getRequestUnit(image)).toBe('image')
  })

  it.each([
    ['second', 'Per second'],
    ['image', 'Per image'],
    ['request', 'Per request'],
  ] as const)('labels %s as %s', (unit, label) => {
    expect(requestUnitLabelKey(unit)).toBe(label)
  })
})

describe('formatSavings', () => {
  it('shows the backend savings percent rounded', () => {
    expect(formatSavings(75.4)).toBe('−75%')
  })

  it.each([undefined, 0, 0.4, -12, Number.NaN])('hides %s', (value) => {
    expect(formatSavings(value)).toBeNull()
  })

  it('never derives savings from prices when the backend sends none', () => {
    const cheaper = model({
      input_price: 1,
      output_price: 2,
      official: { input_price: 10, output_price: 20 },
    })
    expect(formatSavings(cheaper.savings_percent)).toBeNull()
  })
})

describe('getPriceRows', () => {
  it('pairs each set token price with its official price', () => {
    const rows = getPriceRows(
      model({
        input_price: 0.5,
        output_price: 2,
        audio_input_price: 3,
        official: {
          input_price: 1,
          output_price: 8,
          rates: [
            { category: 'audio_input', unit: 'million_tokens', price: 6 },
          ],
        },
      })
    )
    expect(rows).toEqual([
      { key: 'input_price', labelKey: 'Input', price: 0.5, official: 1 },
      { key: 'output_price', labelKey: 'Output', price: 2, official: 8 },
      {
        key: 'audio_input_price',
        labelKey: 'Audio input',
        price: 3,
        official: 6,
      },
    ])
  })

  it('labels a per-second request price and drops an official price in another unit', () => {
    const rows = getPriceRows(
      model({
        model_name: 'seedance-2-0',
        billing_mode: 'per_request',
        request_price: 0.05,
        official: { request_price: 0.3, request_unit: 'request' },
      })
    )
    expect(rows).toEqual([
      {
        key: 'request',
        labelKey: 'Per second',
        price: 0.05,
        official: null,
      },
    ])
  })

  it('lists the cheapest tier of a tiered model', () => {
    const rows = getPriceRows(
      model({ billing_mode: 'tiered', billing_expr: TIERED_EXPR })
    )
    expect(rows.map((row) => [row.key, row.price])).toEqual([
      ['input_price', 1.5],
      ['output_price', 7.5],
      ['cache_read_price', 0.15],
    ])
  })
})

describe('getOfficialLongContextRows', () => {
  it('compares long-context official rates with the flat BoxAI price', () => {
    const rows = getOfficialLongContextRows(
      model({
        input_price: 1,
        output_price: 4,
        official: {
          rates: [
            { category: 'text_input', unit: 'million_tokens', price: 2 },
            {
              category: 'text_input',
              unit: 'million_tokens',
              price: 4,
              context_min_exclusive: 200_000,
            },
            {
              category: 'text_output',
              unit: 'million_tokens',
              price: 9,
              context_min_exclusive: 200_000,
              variant: 'batch',
            },
          ],
        },
      })
    )
    expect(rows).toEqual([
      {
        key: 'long-text_input-200000-1',
        labelKey: 'Input',
        minContextTokens: 200_000,
        official: 4,
        price: 1,
      },
    ])
  })
})

describe('getExampleConversationCost', () => {
  it('prices 2,000 input + 500 output tokens at BoxAI and officially', () => {
    expect(
      getExampleConversationCost(
        model({
          input_price: 1,
          output_price: 4,
          official: { input_price: 3, output_price: 12 },
        })
      )
    ).toEqual({ boxai: 0.004, official: 0.012 })
  })

  it('skips per-request models', () => {
    expect(
      getExampleConversationCost(
        model({ billing_mode: 'per_request', request_price: 0.1 })
      )
    ).toBeNull()
  })
})

describe('shareOfOfficial', () => {
  it.each([
    [0.25, 1, 25],
    [1, 1, 100],
    [1, null, null],
    [1, 0, null],
  ])('%s of %s is %s%%', (price, official, expected) => {
    expect(shareOfOfficial(price, official)).toBe(expected)
  })
})
