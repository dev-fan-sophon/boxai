import { getCurrentIntlLocale } from '@/i18n/languages'

import type { PricingModel } from '../types'

// ----------------------------------------------------------------------------
// Model Helper Utilities
// ----------------------------------------------------------------------------

/**
 * Preferred vendor order (OpenAI / Gemini / DeepSeek / Kimi first; Anthropic
 * later). Unlisted named vendors follow alphabetically; unnamed vendors last.
 * Lower rank sorts earlier; matched case-insensitively on vendor name.
 */
const PREFERRED_VENDOR_RANK: Array<{ match: RegExp; rank: number }> = [
  { match: /^openai$/i, rank: 10 },
  { match: /^(google|gemini)/i, rank: 20 },
  { match: /^deepseek/i, rank: 30 },
  { match: /^(moonshot|kimi)/i, rank: 40 },
  { match: /^(xai|grok)/i, rank: 50 },
  { match: /^(zhipu|智谱|glm)/i, rank: 60 },
  // Anthropic deliberately after the main block
  { match: /^(anthropic|claude)/i, rank: 80 },
]

const DEFAULT_NAMED_VENDOR_RANK = 70
const OTHER_VENDOR_RANK = 1000

function vendorSectionRank(name: string, isOther: boolean): number {
  if (isOther) return OTHER_VENDOR_RANK
  for (const entry of PREFERRED_VENDOR_RANK) {
    if (entry.match.test(name.trim())) {
      return entry.rank
    }
  }
  return DEFAULT_NAMED_VENDOR_RANK
}

/**
 * Shared vendor ordering for Model Hub, playground catalog, and workbench.
 * Empty / missing vendor names sort last (same as the Other bucket).
 */
export function compareVendorNames(
  left: string | null | undefined,
  right: string | null | undefined
): number {
  const leftName = left?.trim() ?? ''
  const rightName = right?.trim() ?? ''
  const rankLeft = vendorSectionRank(leftName || 'Other', !leftName)
  const rankRight = vendorSectionRank(rightName || 'Other', !rightName)
  if (rankLeft !== rankRight) return rankLeft - rankRight
  return leftName.localeCompare(rightName)
}

/**
 * xAI Imagine video and Seedance bill a per-second request price (480p/720p
 * base) multiplied by duration and resolution, so their request price is
 * labelled per second instead of per request.
 */
export function isPerSecondVideoModel(model: PricingModel): boolean {
  const name = model.model_name?.trim().toLowerCase() ?? ''
  if (name.startsWith('grok-imagine-video')) return true
  if (name.includes('seedance')) return true
  if (name === 'video-ray' || name === 'muse-video') return true
  if (
    /^minimax-h3-(origin|cinematic|base)-(standard|quality|fast|enhanced)$/.test(
      name
    )
  ) {
    return true
  }
  return false
}

/** Compact token count for context windows, e.g. "128K", "1M". */
export function formatTokenCount(tokens: number | undefined): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return ''
  const format = new Intl.NumberFormat(getCurrentIntlLocale(), {
    maximumFractionDigits: 1,
  })
  if (tokens >= 1_000_000) return `${format.format(tokens / 1_000_000)}M`
  if (tokens >= 1_000) return `${format.format(tokens / 1_000)}K`
  return format.format(tokens)
}
