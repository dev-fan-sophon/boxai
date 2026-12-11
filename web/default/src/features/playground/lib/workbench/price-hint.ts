import { isPerSecondVideoModel } from '@/features/pricing/lib/model-helpers'
import type { PricingModel } from '@/features/pricing/types'
import { formatCurrencyFromUSD } from '@/lib/currency'

export type PriceHint = {
  kind: 'per_request' | 'token' | 'group' | 'unknown'
  /** Short label for chips, e.g. "⚡0.12 / run" or "Token billing" */
  labelKey: string
  /** Optional numeric fragment already formatted for display */
  amountLabel?: string
  groupRatio?: number
}

/**
 * Build a non-invented price hint from the model's catalog price.
 * - per_request + request_price → per-run price (currency-formatted)
 * - otherwise token billing; include group ratio when available
 */
export function buildPriceHint(
  model: PricingModel | undefined,
  group: string,
  groupRatio?: number
): PriceHint {
  if (!model) {
    return { kind: 'unknown', labelKey: 'Token billing' }
  }

  const resolvedGroupRatio = groupRatio ?? model.group_ratio?.[group]

  // Relay billing prices a tiered model by its expression, so no single
  // catalog price can be shown as a run price.
  if (model.billing_mode === 'tiered') {
    return {
      kind: 'token',
      labelKey: 'Token billing',
      groupRatio: resolvedGroupRatio,
    }
  }

  // Per-second video models wait for the duration×resolution server estimate
  // instead of showing the 480p/sec base as a full run price.
  if (
    model.billing_mode === 'per_request' &&
    typeof model.request_price === 'number' &&
    !isPerSecondVideoModel(model)
  ) {
    const amount = model.request_price * (resolvedGroupRatio ?? 1)
    if (Number.isFinite(amount) && amount > 0) {
      return {
        kind: 'per_request',
        labelKey: 'per run',
        amountLabel: formatCurrencyFromUSD(amount, {
          digitsLarge: 4,
          digitsSmall: 4,
          abbreviate: false,
        }),
        groupRatio: resolvedGroupRatio,
      }
    }
  }

  if (model.billing_mode === 'per_token') {
    return {
      kind: 'token',
      labelKey: 'Token billing',
      amountLabel:
        resolvedGroupRatio && resolvedGroupRatio !== 1
          ? `×${formatRatioAmount(resolvedGroupRatio)}`
          : undefined,
      groupRatio: resolvedGroupRatio,
    }
  }

  if (resolvedGroupRatio && resolvedGroupRatio !== 1) {
    return {
      kind: 'group',
      labelKey: 'Group rate',
      amountLabel: `×${formatRatioAmount(resolvedGroupRatio)}`,
      groupRatio: resolvedGroupRatio,
    }
  }

  return { kind: 'token', labelKey: 'Token billing' }
}

function formatRatioAmount(value: number): string {
  if (value >= 100) return value.toFixed(0)
  if (value >= 10) return value.toFixed(1)
  if (value >= 1) return value.toFixed(2)
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}
