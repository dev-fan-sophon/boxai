import type { TFunction } from 'i18next'

// ----------------------------------------------------------------------------
// Pricing Constants
// ----------------------------------------------------------------------------

/** Sort options for the model list */
export const SORT_OPTIONS = {
  NAME: 'name',
  PRICE: 'price',
  SAVINGS: 'savings',
  CONTEXT: 'context',
  NEWEST: 'newest',
} as const

export type SortOption = (typeof SORT_OPTIONS)[keyof typeof SORT_OPTIONS]

export function getSortLabels(t: TFunction): Record<SortOption, string> {
  return {
    [SORT_OPTIONS.NAME]: t('Name'),
    [SORT_OPTIONS.PRICE]: t('Price: Low to High'),
    [SORT_OPTIONS.SAVINGS]: t('Biggest savings'),
    [SORT_OPTIONS.CONTEXT]: t('Largest context'),
    [SORT_OPTIONS.NEWEST]: t('Newest release'),
  }
}

/** Filter values */
export const FILTER_ALL = 'all'

/** Models per page in the comparison list */
export const DEFAULT_PRICING_PAGE_SIZE = 50
