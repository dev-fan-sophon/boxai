import { getCurrentIntlLocale } from '@/i18n/languages'

// ----------------------------------------------------------------------------
// Rankings formatting helpers
// ----------------------------------------------------------------------------

const TOKEN_AXIS_UNITS: Array<{ divisor: number; suffix: string }> = [
  { divisor: 1_000_000_000_000, suffix: 'T' },
  { divisor: 1_000_000_000, suffix: 'B' },
  { divisor: 1_000_000, suffix: 'M' },
  { divisor: 1_000, suffix: 'K' },
]

/**
 * Build a tick formatter that renders every tick on one axis in the same unit
 * and precision. `formatTokens` picks its unit per value, which on a single
 * axis yields mixed ticks like `500K` next to `1.00M`; ticks are only
 * comparable when they share a scale.
 */
export function createTokenAxisFormatter(
  maxValue: number
): (value: number) => string {
  const unit = TOKEN_AXIS_UNITS.find((entry) => maxValue >= entry.divisor)
  return (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return '0'
    if (!unit) return Math.round(value).toLocaleString(getCurrentIntlLocale())
    const scaled = value / unit.divisor
    return `${scaled.toFixed(scaled < 10 ? 1 : 0)}${unit.suffix}`
  }
}

/** Format a token count as `1.2B`, `42M`, `980K`, or `512`. */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1_000_000_000_000) {
    return `${(value / 1_000_000_000_000).toFixed(2)}T`
  }
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(value >= 10_000_000_000 ? 1 : 2)}B`
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 1 : 2)}M`
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`
  }
  return value.toLocaleString(getCurrentIntlLocale())
}

/** Format a 0..1 share as a percentage with two decimals. */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return '0%'
  if (share < 0.001) return '<0.1%'
  return `${(share * 100).toFixed(share < 0.01 ? 2 : 1)}%`
}

/** Format a release date like `Oct 12, 2025`. */
export function formatReleaseDate(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  return new Date(ts).toLocaleDateString(getCurrentIntlLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
