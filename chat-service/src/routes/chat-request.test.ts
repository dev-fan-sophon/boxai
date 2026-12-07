import { describe, expect, test } from 'bun:test'

import { chatRequestSchema } from './chat-request'

const baseRequest = {
  model: 'test-model',
  requestKey: '123e4567-e89b-42d3-a456-426614174000',
}

describe('chat request reasoning', () => {
  test.each([
    'provider-default',
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ] as const)('accepts %s', (reasoning) => {
    const result = chatRequestSchema.safeParse({ ...baseRequest, reasoning })

    expect(result.success).toBe(true)
    if (result.success) expect(result.data.reasoning).toBe(reasoning)
  })

  test.each(['', 'default', 'extra-high', 1, null])(
    'rejects unsupported value %p',
    (reasoning) => {
      expect(
        chatRequestSchema.safeParse({ ...baseRequest, reasoning }).success
      ).toBe(false)
    }
  )

  test('allows reasoning to be omitted', () => {
    const result = chatRequestSchema.safeParse(baseRequest)

    expect(result.success).toBe(true)
    if (result.success) expect(result.data.reasoning).toBeUndefined()
  })
})

describe('chat request sampling parameters', () => {
  test('accepts all 6 sampling parameters within valid bounds', () => {
    const result = chatRequestSchema.safeParse({
      ...baseRequest,
      temperature: 0.7,
      topP: 0.9,
      maxOutputTokens: 4096,
      frequencyPenalty: 0.5,
      presencePenalty: -0.5,
      seed: 42,
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.temperature).toBe(0.7)
      expect(result.data.topP).toBe(0.9)
      expect(result.data.maxOutputTokens).toBe(4096)
      expect(result.data.frequencyPenalty).toBe(0.5)
      expect(result.data.presencePenalty).toBe(-0.5)
      expect(result.data.seed).toBe(42)
    }
  })

  test('rejects out-of-range sampling values', () => {
    expect(
      chatRequestSchema.safeParse({ ...baseRequest, temperature: 3 }).success
    ).toBe(false)
    expect(
      chatRequestSchema.safeParse({ ...baseRequest, topP: 1.5 }).success
    ).toBe(false)
    expect(
      chatRequestSchema.safeParse({ ...baseRequest, maxOutputTokens: 0 }).success
    ).toBe(false)
  })
})
