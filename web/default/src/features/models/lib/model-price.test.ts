import { describe, expect, it } from 'vitest'

import type { Model, OfficialPricingReference } from '../types'
import {
  buildManualOfficialReference,
  missingModelChecks,
  officialSavingsPercent,
  pricesAtOfficialPercent,
  summarizeOfficialPrice,
} from './model-price'

describe('summarizeOfficialPrice', () => {
  it('uses base rates and skips long-context, variant and conditional rows', () => {
    const reference: OfficialPricingReference = {
      rates: [
        {
          category: 'text_input',
          unit: 'million_tokens',
          price: 6,
          context_min_exclusive: 200000,
        },
        { category: 'text_input', unit: 'million_tokens', price: 3 },
        { category: 'text_output', unit: 'million_tokens', price: 15 },
        {
          category: 'cache_read',
          unit: 'million_tokens',
          price: 0.1,
          variant: 'batch',
        },
        { category: 'cache_read', unit: 'million_tokens', price: 0.3 },
        { category: 'audio_input', unit: 'million_tokens', price: 40 },
      ],
    }

    expect(summarizeOfficialPrice(reference)).toEqual({
      input_price: 3,
      output_price: 15,
      cache_read_price: 0.3,
      audio_input_price: 40,
    })
  })

  it('takes a per-call price only when exactly one rate is per call', () => {
    expect(
      summarizeOfficialPrice({
        rates: [{ category: 'video_output', unit: 'second', price: 0.4 }],
      })
    ).toEqual({ request_price: 0.4, request_unit: 'second' })
    expect(
      summarizeOfficialPrice({
        rates: [
          { category: 'image_output', unit: 'image', price: 0.04 },
          { category: 'image_output', unit: 'image', price: 0.08 },
        ],
      })
    ).toEqual({})
  })

  it('falls back to the reference totals when rates lack them', () => {
    expect(
      summarizeOfficialPrice({
        rates: [],
        input_price: 2,
        output_price: 8,
        cache_read_price: 0.5,
      })
    ).toEqual({ input_price: 2, output_price: 8, cache_read_price: 0.5 })
  })
})

describe('officialSavingsPercent', () => {
  it('blends token prices 3 parts input to 1 part output', () => {
    // (3*1 + 4) / (3*2 + 8) = 7 / 14 → 50% cheaper.
    expect(
      officialSavingsPercent(
        {
          billing_mode: 'per_token',
          input_price: 1,
          output_price: 4,
          request_price: null,
        },
        { input_price: 2, output_price: 8 }
      )
    ).toBe(50)
  })

  it('compares per-request prices directly', () => {
    expect(
      officialSavingsPercent(
        {
          billing_mode: 'per_request',
          input_price: null,
          output_price: null,
          request_price: 0.03,
        },
        { request_price: 0.04 }
      )
    ).toBe(25)
  })

  it('is null without both sides or for tiered prices', () => {
    expect(
      officialSavingsPercent(
        {
          billing_mode: 'per_token',
          input_price: 1,
          output_price: null,
          request_price: null,
        },
        { input_price: 2, output_price: 8 }
      )
    ).toBeNull()
    expect(
      officialSavingsPercent(
        {
          billing_mode: 'tiered',
          input_price: null,
          output_price: null,
          request_price: null,
        },
        { input_price: 2, output_price: 8 }
      )
    ).toBeNull()
  })
})

describe('pricesAtOfficialPercent', () => {
  it('fills only the fields of the mode that have an official price', () => {
    const official = {
      input_price: 3,
      output_price: 15,
      cache_read_price: 0.3,
      request_price: 0.4,
    }
    expect(pricesAtOfficialPercent(official, 70, 'per_token')).toEqual({
      input_price: 2.1,
      output_price: 10.5,
      cache_read_price: 0.21,
    })
    expect(pricesAtOfficialPercent(official, 50, 'per_request')).toEqual({
      request_price: 0.2,
    })
  })
})

describe('buildManualOfficialReference', () => {
  it('stores a USD reference the server summarizes back to the same prices', () => {
    const reference = buildManualOfficialReference({
      input_price: 1.25,
      output_price: 10,
      cache_read_price: null,
      cache_write_price: null,
      request_price: 0.5,
      request_unit: 'second',
      source_url: ' https://example.com/pricing ',
      verified_at: '2026-12-01',
    })

    expect(reference).toEqual({
      currency: 'USD',
      source_url: 'https://example.com/pricing',
      verified_at: '2026-12-01',
      rates: [
        { category: 'text_input', unit: 'million_tokens', price: 1.25 },
        { category: 'text_output', unit: 'million_tokens', price: 10 },
        { category: 'video_output', unit: 'second', price: 0.5 },
      ],
    })
    expect(summarizeOfficialPrice(reference)).toEqual({
      input_price: 1.25,
      output_price: 10,
      request_price: 0.5,
      request_unit: 'second',
    })
  })
})

describe('missingModelChecks', () => {
  const complete = {
    billing_mode: 'per_token',
    capabilities: '["streaming"]',
    context_length: 128000,
  } as Model

  it('passes a complete model', () => {
    expect(missingModelChecks(complete, true, true)).toEqual([])
  })

  it('lists every missing item and checks the official price only when known', () => {
    const bare = {
      billing_mode: '',
      capabilities: '[]',
      context_length: 0,
    } as Model
    expect(missingModelChecks(bare, false)).toEqual([
      'price',
      'route',
      'capabilities',
      'context_length',
    ])
    expect(missingModelChecks(complete, true, false)).toEqual([
      'official_price',
    ])
  })
})
