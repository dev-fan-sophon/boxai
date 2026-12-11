import { describe, expect, it } from 'vitest'

import { compareVendorNames } from './model-helpers'

describe('compareVendorNames', () => {
  it('compareVendorNames puts OpenAI, Google, DeepSeek, Moonshot before Anthropic and unnamed vendors', () => {
    const names = [
      'Anthropic',
      'OpenAI',
      'DeepSeek',
      'Google',
      'Moonshot AI',
      '',
      'xAI',
    ]
    expect([...names].sort(compareVendorNames)).toEqual([
      'OpenAI',
      'Google',
      'DeepSeek',
      'Moonshot AI',
      'xAI',
      'Anthropic',
      '',
    ])
  })
})
