import { describe, expect, it } from 'vitest'

import {
  CACHE_MODE_OPENAI_TTL,
  evalExprLocally,
  generateExprFromVisualConfig,
  getTierCacheMode,
  normalizeVisualTier,
} from './tier-expr'

const extras = {
  cacheReadTokens: 4000,
  cacheCreateTokens: 3000,
  cacheCreate1hTokens: 0,
  cacheCreate12hTokens: 4000,
  imageTokens: 0,
  imageOutputTokens: 0,
  audioInputTokens: 0,
  audioOutputTokens: 0,
}

describe('OpenAI 12h cache write pricing', () => {
  it('prices 12h writes with cc12h in the visual editor', () => {
    const tier = normalizeVisualTier({
      label: 'base',
      input_unit_cost: 10,
      output_unit_cost: 50,
      cache_create_unit_cost: 12.5,
      cache_create_12h_unit_cost: 25,
    })
    expect(getTierCacheMode(tier)).toBe(CACHE_MODE_OPENAI_TTL)
    expect(generateExprFromVisualConfig({ tiers: [tier] })).toBe(
      'tier("base", p * 10 + c * 50 + cc * 12.5 + cc12h * 25)'
    )
  })

  it('bills unpriced 12h writes at twice the cc price', () => {
    const priced = evalExprLocally(
      'tier("base", p * 10 + cr * 1 + cc * 12.5 + cc12h * 25)',
      1000,
      0,
      extras
    )
    const folded = evalExprLocally(
      'tier("base", p * 10 + cr * 1 + cc * 12.5)',
      1000,
      0,
      extras
    )
    expect(priced.cost).toBe(151500)
    expect(folded.cost).toBe(151500)
  })

  it('evaluates multi-tier ternary expressions with short-circuiting matchedTier', () => {
    const expr =
      'len <= 200000 ? tier("standard", p * 3 + c * 15) : tier("long_context", p * 6 + c * 22.5)'
    const std = evalExprLocally(expr, 1000, 100, {
      ...extras,
      cacheReadTokens: 0,
      cacheCreateTokens: 0,
      cacheCreate12hTokens: 0,
    })
    expect(std.error).toBeNull()
    expect(std.matchedTier).toBe('standard')
    expect(std.cost).toBe(4500)

    const longCtx = evalExprLocally(expr, 250000, 100, {
      ...extras,
      cacheReadTokens: 0,
      cacheCreateTokens: 0,
      cacheCreate12hTokens: 0,
    })
    expect(longCtx.error).toBeNull()
    expect(longCtx.matchedTier).toBe('long_context')
    expect(longCtx.cost).toBe(1502250)
  })

  it('supports version prefixes and allowlisted math helpers', () => {
    const res = evalExprLocally(
      'v1:tier("base", max(p * 2, 100) + floor(c * 1.5))',
      10,
      5,
      extras
    )
    expect(res.error).toBeNull()
    expect(res.matchedTier).toBe('base')
    expect(res.cost).toBe(107)
  })

  it('rejects arbitrary JS payloads safely', () => {
    const payloads = [
      '(() => 1)()',
      'constructor.constructor("return 42")()',
      'globalThis.fetch("https://evil.test")',
      'p + (0, 1)',
    ]
    for (const payload of payloads) {
      const res = evalExprLocally(payload, 10, 10, extras)
      expect(res.cost).toBe(0)
      expect(res.matchedTier).toBe('')
      expect(res.error).toBeTruthy()
    }
  })
})
