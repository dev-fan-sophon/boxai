import { FILTER_ALL, SORT_OPTIONS } from '../constants'
import type { IntegrationProfile, PricingModel } from '../types'
import { getModelFeatures, type ModelFeature } from './capabilities'
import { getBlendedPrice } from './price'

// ----------------------------------------------------------------------------
// Filter Utilities
// ----------------------------------------------------------------------------

export type ModelFilters = {
  search: string
  vendor: string
  capability: string
  endpointType: string
  integrationProfiles?: IntegrationProfile[]
  tag: string
  sortBy: string
}

function matchesSearch(model: PricingModel, query: string): boolean {
  return [
    model.model_name,
    model.display_name,
    model.description,
    model.tags,
    model.vendor_name,
  ].some((value) => value?.toLowerCase().includes(query))
}

/**
 * Models with a verified, explicit integration for the given protocol.
 */
export function filterByEndpointType(
  models: PricingModel[],
  endpointType: string,
  integrationProfiles: IntegrationProfile[] = []
): PricingModel[] {
  if (endpointType === FILTER_ALL) return models
  const profileIds = new Set(
    integrationProfiles
      .filter((profile) => profile.protocol === endpointType)
      .map((profile) => profile.id)
  )
  return models.filter((model) =>
    model.integrations?.some(
      (item) =>
        item.verified &&
        item.source === 'explicit' &&
        profileIds.has(item.profile_id)
    )
  )
}

/** Ascending comparison that puts missing values last. */
function compareNullableAsc(left: number | null, right: number | null) {
  if (left == null && right == null) return 0
  if (left == null) return 1
  if (right == null) return -1
  return left - right
}

function releaseTime(model: PricingModel): number | null {
  const time = model.release_date ? Date.parse(model.release_date) : Number.NaN
  return Number.isFinite(time) ? time : null
}

function sortModels(models: PricingModel[], sortBy: string): PricingModel[] {
  const byName = (a: PricingModel, b: PricingModel) =>
    (a.model_name || '').localeCompare(b.model_name || '')
  const sorted = [...models]

  switch (sortBy) {
    case SORT_OPTIONS.PRICE:
      sorted.sort(
        (a, b) =>
          compareNullableAsc(getBlendedPrice(a), getBlendedPrice(b)) ||
          byName(a, b)
      )
      break
    case SORT_OPTIONS.SAVINGS:
      sorted.sort(
        (a, b) =>
          compareNullableAsc(
            a.savings_percent != null ? -a.savings_percent : null,
            b.savings_percent != null ? -b.savings_percent : null
          ) || byName(a, b)
      )
      break
    case SORT_OPTIONS.CONTEXT:
      sorted.sort(
        (a, b) =>
          compareNullableAsc(
            a.context_length ? -a.context_length : null,
            b.context_length ? -b.context_length : null
          ) || byName(a, b)
      )
      break
    case SORT_OPTIONS.NEWEST:
      sorted.sort((a, b) => {
        const left = releaseTime(a)
        const right = releaseTime(b)
        return (
          compareNullableAsc(
            left != null ? -left : null,
            right != null ? -right : null
          ) || byName(a, b)
        )
      })
      break
    default:
      sorted.sort(byName)
  }

  return sorted
}

/**
 * Apply all filters and sorting to models
 */
export function filterAndSortModels(
  models: PricingModel[],
  filters: ModelFilters
): PricingModel[] {
  const query = filters.search.trim().toLowerCase()
  const tag = filters.tag.toLowerCase()
  let result = models.filter((model) => {
    if (query && !matchesSearch(model, query)) return false
    if (filters.vendor !== FILTER_ALL && model.vendor_name !== filters.vendor) {
      return false
    }
    if (
      filters.capability !== FILTER_ALL &&
      !getModelFeatures(model).includes(filters.capability as ModelFeature)
    ) {
      return false
    }
    if (
      filters.tag !== FILTER_ALL &&
      !parseTags(model.tags)
        .map((item) => item.toLowerCase())
        .includes(tag)
    ) {
      return false
    }
    return true
  })
  result = filterByEndpointType(
    result,
    filters.endpointType,
    filters.integrationProfiles
  )
  return sortModels(result, filters.sortBy)
}

/**
 * Parse tags from comma-separated string
 */
export function parseTags(tagsString?: string): string[] {
  if (!tagsString) return []
  return tagsString
    .split(/[,;|\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
}

/**
 * Extract all unique tags from models
 */
export function extractAllTags(models: PricingModel[]): string[] {
  const tagSet = new Set<string>()
  for (const model of models) {
    for (const tag of parseTags(model.tags)) tagSet.add(tag.toLowerCase())
  }
  return [...tagSet].sort((a, b) => a.localeCompare(b))
}
