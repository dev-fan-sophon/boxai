import type {
  Model,
  ModelPriceFields,
  OfficialPriceRate,
  OfficialPricingReference,
} from '../types'

/** Token prices, USD per 1M tokens, in display order. */
export const TOKEN_PRICE_FIELDS = [
  'input_price',
  'output_price',
  'cache_read_price',
  'cache_write_price',
  'image_input_price',
  'audio_input_price',
  'audio_output_price',
] as const

export type TokenPriceField = (typeof TOKEN_PRICE_FIELDS)[number]

export type PriceField = TokenPriceField | 'request_price'

/** The official rate category each token price is compared with. */
const OFFICIAL_TOKEN_CATEGORIES: Record<TokenPriceField, string> = {
  input_price: 'text_input',
  output_price: 'text_output',
  cache_read_price: 'cache_read',
  cache_write_price: 'cache_write',
  image_input_price: 'image_input',
  audio_input_price: 'audio_input',
  audio_output_price: 'audio_output',
}

/** Units a per-call sale price is compared with. */
export const REQUEST_PRICE_UNITS = ['request', 'image', 'second'] as const

export type RequestPriceUnit = (typeof REQUEST_PRICE_UNITS)[number]

/** The rate category a manual per-call official price is stored under. */
const REQUEST_UNIT_CATEGORIES: Record<RequestPriceUnit, string> = {
  request: 'request',
  image: 'image_output',
  second: 'video_output',
}

/** The base official price for each price field, USD. */
export type OfficialPriceSummary = Partial<Record<PriceField, number>> & {
  request_unit?: string
}

/** The price fields of a model as the pricing endpoint expects them. */
export function modelPriceFields(model: Model): ModelPriceFields {
  return {
    billing_mode: model.billing_mode ?? '',
    input_price: model.input_price ?? null,
    output_price: model.output_price ?? null,
    cache_read_price: model.cache_read_price ?? null,
    cache_write_price: model.cache_write_price ?? null,
    image_input_price: model.image_input_price ?? null,
    audio_input_price: model.audio_input_price ?? null,
    audio_output_price: model.audio_output_price ?? null,
    request_price: model.request_price ?? null,
    billing_expr: model.billing_expr ?? '',
  }
}

/**
 * The official base prices, as the server summarizes them: only rates for the
 * shortest context with no variant or condition count, and a per-call price
 * only when exactly one rate is billed per request, image or second.
 */
export function summarizeOfficialPrice(
  reference: OfficialPricingReference
): OfficialPriceSummary {
  const summary: OfficialPriceSummary = {}
  const requestRates: OfficialPriceRate[] = []
  for (const rate of reference.rates ?? []) {
    if (rate.context_min_exclusive != null || rate.variant || rate.condition) {
      continue
    }
    for (const field of TOKEN_PRICE_FIELDS) {
      if (
        rate.unit === 'million_tokens' &&
        rate.category === OFFICIAL_TOKEN_CATEGORIES[field] &&
        summary[field] === undefined
      ) {
        summary[field] = rate.price
      }
    }
    if ((REQUEST_PRICE_UNITS as readonly string[]).includes(rate.unit)) {
      requestRates.push(rate)
    }
  }
  if (requestRates.length === 1) {
    summary.request_price = requestRates[0].price
    summary.request_unit = requestRates[0].unit
  }
  if (summary.input_price === undefined && reference.input_price) {
    summary.input_price = reference.input_price
  }
  if (summary.output_price === undefined && reference.output_price != null) {
    summary.output_price = reference.output_price
  }
  if (
    summary.cache_read_price === undefined &&
    reference.cache_read_price != null
  ) {
    summary.cache_read_price = reference.cache_read_price
  }
  return summary
}

/**
 * How much cheaper the sale price is than the official price, in whole
 * percent. Token prices compare a blend of 3 parts input to 1 part output;
 * per-request prices compare directly. Null when they cannot be compared.
 */
export function officialSavingsPercent(
  price: Pick<
    ModelPriceFields,
    'billing_mode' | 'input_price' | 'output_price' | 'request_price'
  >,
  official: OfficialPriceSummary
): number | null {
  let ours: number
  let theirs: number
  if (price.billing_mode === 'per_token') {
    if (
      price.input_price == null ||
      price.output_price == null ||
      official.input_price === undefined ||
      official.output_price === undefined
    ) {
      return null
    }
    ours = 3 * price.input_price + price.output_price
    theirs = 3 * official.input_price + official.output_price
  } else if (price.billing_mode === 'per_request') {
    if (price.request_price == null || official.request_price === undefined) {
      return null
    }
    ours = price.request_price
    theirs = official.request_price
  } else {
    return null
  }
  if (theirs <= 0) return null
  return Math.round((1 - ours / theirs) * 100)
}

/**
 * Prices at `percent` of the official price for every field of the billing
 * mode that has an official counterpart.
 */
export function pricesAtOfficialPercent(
  official: OfficialPriceSummary,
  percent: number,
  mode: 'per_token' | 'per_request'
): Partial<Record<PriceField, number>> {
  const fields: readonly PriceField[] =
    mode === 'per_token' ? TOKEN_PRICE_FIELDS : ['request_price']
  const result: Partial<Record<PriceField, number>> = {}
  for (const field of fields) {
    const value = official[field]
    if (value !== undefined) {
      // toPrecision drops floating-point noise such as 0.30000000000000004.
      result[field] = Number(((value * percent) / 100).toPrecision(12))
    }
  }
  return result
}

/**
 * A price typed by an admin: empty is null, anything else must be a finite
 * number of at least 0. Returns NaN for invalid input.
 */
export function parsePriceDraft(draft: string): number | null {
  const trimmed = draft.trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) && value >= 0 ? value : Number.NaN
}

export type ManualOfficialPrice = {
  input_price: number | null
  output_price: number | null
  cache_read_price: number | null
  cache_write_price: number | null
  request_price: number | null
  request_unit: RequestPriceUnit
  source_url: string
  verified_at: string
}

/** The reference stored as a model's manual official price override. */
export function buildManualOfficialReference(
  manual: ManualOfficialPrice
): OfficialPricingReference {
  const rates: OfficialPriceRate[] = []
  const tokenFields = [
    'input_price',
    'output_price',
    'cache_read_price',
    'cache_write_price',
  ] as const
  for (const field of tokenFields) {
    const price = manual[field]
    if (price != null) {
      rates.push({
        category: OFFICIAL_TOKEN_CATEGORIES[field],
        unit: 'million_tokens',
        price,
      })
    }
  }
  if (manual.request_price != null) {
    rates.push({
      category: REQUEST_UNIT_CATEGORIES[manual.request_unit],
      unit: manual.request_unit,
      price: manual.request_price,
    })
  }
  return {
    currency: 'USD',
    source_url: manual.source_url.trim(),
    verified_at: manual.verified_at.trim(),
    rates,
  }
}

export type ModelCheck =
  | 'price'
  | 'route'
  | 'capabilities'
  | 'context_length'
  | 'official_price'

/**
 * The completeness checks a model fails. The official price is only checked
 * when it is known (it is loaded per model, not with the list).
 */
export function missingModelChecks(
  model: Model,
  hasRoute: boolean,
  hasOfficialPrice?: boolean
): ModelCheck[] {
  const missing: ModelCheck[] = []
  if (!model.billing_mode) missing.push('price')
  if (!hasRoute) missing.push('route')
  let capabilities: unknown = null
  try {
    capabilities = JSON.parse(model.capabilities || 'null')
  } catch {
    // Unparseable capabilities count as none.
  }
  if (!Array.isArray(capabilities) || capabilities.length === 0) {
    missing.push('capabilities')
  }
  if (!model.context_length) missing.push('context_length')
  if (hasOfficialPrice === false) missing.push('official_price')
  return missing
}
