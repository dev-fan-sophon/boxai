import { describe, expect, it } from 'vitest'

import { formatRestCountdown, keyHealthSummaryVariant } from './key-health'

describe('formatRestCountdown', () => {
  const now = 1_000_000 * 1000
  it.each([
    [1_000_000 + 12, '12s'],
    [1_000_000 + 245, '4m 05s'],
    [1_000_000 + 3720, '1h 02m'],
    [1_000_000, ''],
    [999_000, ''],
  ])('until %d → %s', (until, expected) => {
    expect(formatRestCountdown(until, now)).toBe(expected)
  })
})

describe('keyHealthSummaryVariant', () => {
  it.each([
    [{ alive: 3, total: 3 }, 'success'],
    [{ alive: 1, total: 3 }, 'warning'],
    [{ alive: 0, total: 3 }, 'danger'],
  ] as const)('%o → %s', (summary, expected) => {
    expect(keyHealthSummaryVariant(summary)).toBe(expected)
  })
})
