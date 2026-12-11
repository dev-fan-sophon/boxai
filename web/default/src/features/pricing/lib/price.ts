import { formatCurrencyFromUSD } from '@/lib/currency'

import type { OfficialPrice, PricingModel } from '../types'
import {
  parseTiersFromExpr,
  splitBillingExprAndRequestRules,
  type ParsedTier,
} from './billing-expr'
import { isPerSecondVideoModel } from './model-helpers'

// ----------------------------------------------------------------------------
// Model price module: the one place list and detail read prices from.
// Token prices are USD per 1M tokens; request prices are USD per unit.
// ----------------------------------------------------------------------------

/** Unit a per-request price is charged in. */
export type RequestUnit = 'second' | 'image' | 'request'

type TokenPriceField =
  | 'input_price'
  | 'output_price'
  | 'cache_read_price'
  | 'cache_write_price'
  | 'image_input_price'
  | 'audio_input_price'
  | 'audio_output_price'

type OfficialTokenField = Exclude<
  keyof OfficialPrice,
  'request_price' | 'request_unit' | 'source_url' | 'verified_at' | 'rates'
>

export type PriceRow = {
  key: string
  /** English i18n key for the row label. */
  labelKey: string
  /** BoxAI price in USD. */
  price: number
  /** Official price in USD for the same unit, when published. */
  official: number | null
}

const TOKEN_PRICE_ROWS: Array<{
  field: TokenPriceField
  labelKey: string
  official?: OfficialTokenField
  /** Category of the matching official rate, for rows without a summary. */
  officialCategory?: string
}> = [
  { field: 'input_price', labelKey: 'Input', official: 'input_price' },
  { field: 'output_price', labelKey: 'Output', official: 'output_price' },
  {
    field: 'cache_read_price',
    labelKey: 'Cache read',
    official: 'cache_read_price',
  },
  {
    field: 'cache_write_price',
    labelKey: 'Cache write',
    official: 'cache_write_price',
  },
  { field: 'image_input_price', labelKey: 'Image input' },
  {
    field: 'audio_input_price',
    labelKey: 'Audio input',
    officialCategory: 'audio_input',
  },
  {
    field: 'audio_output_price',
    labelKey: 'Audio output',
    officialCategory: 'audio_output',
  },
]

/** Same weighting the backend uses for savings: 3 parts input, 1 output. */
const INPUT_WEIGHT = 3

/** Tokens in the worked example shown on the detail page. */
export const EXAMPLE_INPUT_TOKENS = 2_000
export const EXAMPLE_OUTPUT_TOKENS = 500

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

/** Format a USD amount in the viewer's display currency. */
export function formatPrice(amountUSD: number | null | undefined): string {
  return formatCurrencyFromUSD(amountUSD, {
    digitsLarge: 4,
    digitsSmall: 6,
    abbreviate: false,
  })
}

/**
 * Unit of a per-request price. Per-second video is recognised by name, as
 * billing does; otherwise the official unit, then image-only output, decide.
 */
export function getRequestUnit(model: PricingModel): RequestUnit {
  if (isPerSecondVideoModel(model)) return 'second'
  const officialUnit = model.official?.request_unit
  if (officialUnit) return officialUnit
  const output = model.output_modalities ?? []
  if (output.includes('image') && !output.includes('text')) return 'image'
  return 'request'
}

export function requestUnitLabelKey(
  unit: RequestUnit
): 'Per second' | 'Per image' | 'Per request' {
  if (unit === 'second') return 'Per second'
  if (unit === 'image') return 'Per image'
  return 'Per request'
}

/** Official per-request price, only when it is charged in the same unit. */
export function getOfficialRequestPrice(model: PricingModel): number | null {
  const official = model.official
  if (!official || official.request_unit !== getRequestUnit(model)) return null
  return positive(official.request_price)
}

/**
 * The tier with the cheapest blended price, used as the "from" price of a
 * tiered model. Null when the expression has no parseable tier.
 */
export function getLowestTier(model: PricingModel): ParsedTier | null {
  if (model.billing_mode !== 'tiered' || !model.billing_expr) return null
  const { billingExpr } = splitBillingExprAndRequestRules(model.billing_expr)
  let lowest: ParsedTier | null = null
  let lowestBlended = Number.POSITIVE_INFINITY
  for (const tier of parseTiersFromExpr(billingExpr)) {
    const input = Number(tier.inputPrice) || 0
    const output = Number(tier.outputPrice) || 0
    if (input <= 0 && output <= 0) continue
    const blended = INPUT_WEIGHT * input + output
    if (blended < lowestBlended) {
      lowest = tier
      lowestBlended = blended
    }
  }
  return lowest
}

/**
 * Input and output price per 1M tokens as shown in the list. Tiered models
 * report their cheapest tier.
 */
export function getTokenPrices(model: PricingModel): {
  input: number | null
  output: number | null
} {
  if (model.billing_mode === 'tiered') {
    const tier = getLowestTier(model)
    return {
      input: tier ? positive(Number(tier.inputPrice)) : null,
      output: tier ? positive(Number(tier.outputPrice)) : null,
    }
  }
  if (model.billing_mode === 'per_token') {
    return {
      input: positive(model.input_price),
      output: positive(model.output_price),
    }
  }
  return { input: null, output: null }
}

/**
 * Price used to sort the list: 3 × input + output per 1M tokens, or the
 * request price for per-request models. Null sorts last.
 */
export function getBlendedPrice(model: PricingModel): number | null {
  if (model.billing_mode === 'per_request') {
    return positive(model.request_price)
  }
  const prices = getTokenPrices(model)
  if (prices.input == null && prices.output == null) return null
  return INPUT_WEIGHT * (prices.input ?? 0) + (prices.output ?? 0)
}

/**
 * Savings label from the backend's `savings_percent`, e.g. "−75%". Never
 * derived on the client. Null when the model is not cheaper.
 */
export function formatSavings(percent: number | undefined): string | null {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null
  const rounded = Math.round(Math.min(percent, 100))
  if (rounded <= 0) return null
  return `\u2212${rounded}%`
}

/** BoxAI price as a whole percent of the official one. */
export function shareOfOfficial(
  price: number,
  official: number | null
): number | null {
  if (official == null || official <= 0) return null
  return Math.round((price / official) * 100)
}

/** Every price the model sets, paired with its official price. */
export function getPriceRows(model: PricingModel): PriceRow[] {
  if (model.billing_mode === 'per_request') {
    const price = positive(model.request_price)
    if (price == null) return []
    return [
      {
        key: 'request',
        labelKey: requestUnitLabelKey(getRequestUnit(model)),
        price,
        official: getOfficialRequestPrice(model),
      },
    ]
  }
  // Tiered models list their cheapest tier; the tier table shows the rest.
  const lowestTier = getLowestTier(model)
  const prices: Partial<Record<TokenPriceField, number | null>> =
    model.billing_mode === 'tiered'
      ? {
          input_price: Number(lowestTier?.inputPrice) || null,
          output_price: Number(lowestTier?.outputPrice) || null,
          cache_read_price: Number(lowestTier?.cacheReadPrice) || null,
          cache_write_price: Number(lowestTier?.cacheCreatePrice) || null,
        }
      : model

  const official = model.official
  return TOKEN_PRICE_ROWS.flatMap((row) => {
    const price = positive(prices[row.field])
    if (price == null) return []
    let officialPrice: number | null = null
    if (row.official) {
      officialPrice = positive(official?.[row.official])
    } else if (row.officialCategory) {
      officialPrice = positive(
        official?.rates?.find(
          (rate) =>
            rate.category === row.officialCategory &&
            rate.unit === 'million_tokens' &&
            rate.context_min_exclusive == null &&
            !rate.variant &&
            !rate.condition
        )?.price
      )
    }
    return [
      {
        key: row.field,
        labelKey: row.labelKey,
        price,
        official: officialPrice,
      },
    ]
  })
}

/** Label keys of official rate categories shown as long-context rows. */
const OFFICIAL_CATEGORY_LABEL_KEYS: Record<string, string> = {
  text_input: 'Input',
  text_output: 'Output',
  cache_read: 'Cache read',
  cache_write: 'Cache write',
  audio_input: 'Audio input',
  audio_output: 'Audio output',
  image_output: 'Image output',
}

const CATEGORY_PRICE_FIELDS: Record<string, TokenPriceField> = {
  text_input: 'input_price',
  text_output: 'output_price',
  cache_read: 'cache_read_price',
  cache_write: 'cache_write_price',
  audio_input: 'audio_input_price',
  audio_output: 'audio_output_price',
}

export type LongContextRow = {
  key: string
  labelKey: string
  /** Flat BoxAI price for the same category; null for tiered models. */
  price: number | null
  official: number
  /** The official rate applies above this many context tokens. */
  minContextTokens: number
}

/**
 * Official rates that only apply above a context size. A per-token BoxAI
 * price is flat, so it is compared as is; tiered models show their own
 * long-context tier in the tier table instead.
 */
export function getOfficialLongContextRows(
  model: PricingModel
): LongContextRow[] {
  return (model.official?.rates ?? []).flatMap((rate, index) => {
    const labelKey = OFFICIAL_CATEGORY_LABEL_KEYS[rate.category]
    if (
      !labelKey ||
      rate.unit !== 'million_tokens' ||
      rate.context_min_exclusive == null ||
      rate.variant ||
      rate.condition
    ) {
      return []
    }
    const field = CATEGORY_PRICE_FIELDS[rate.category]
    return [
      {
        key: `long-${rate.category}-${rate.context_min_exclusive}-${index}`,
        labelKey,
        minContextTokens: rate.context_min_exclusive,
        official: rate.price,
        price:
          model.billing_mode === 'per_token' && field
            ? positive(model[field])
            : null,
      },
    ]
  })
}

/**
 * Cost of one 2,000-input + 500-output conversation at BoxAI and at the
 * official price. Only for token models with both input and output prices.
 */
export function getExampleConversationCost(
  model: PricingModel
): { boxai: number; official: number | null } | null {
  const prices = getTokenPrices(model)
  if (prices.input == null || prices.output == null) return null
  const cost = (input: number, output: number) =>
    (EXAMPLE_INPUT_TOKENS * input + EXAMPLE_OUTPUT_TOKENS * output) / 1_000_000
  const officialInput = positive(model.official?.input_price)
  const officialOutput = positive(model.official?.output_price)
  return {
    boxai: cost(prices.input, prices.output),
    official:
      officialInput != null && officialOutput != null
        ? cost(officialInput, officialOutput)
        : null,
  }
}
