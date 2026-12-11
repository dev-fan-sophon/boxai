import { useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useCallback } from 'react'

import { FILTER_ALL, SORT_OPTIONS } from '../constants'
import { filterAndSortModels, extractAllTags } from '../lib/filters'
import type { IntegrationProfile, PricingModel } from '../types'

export type PricingSearch = {
  search?: string
  sort?: string
  vendor?: string
  capability?: string
  endpointType?: string
  tag?: string
}

export function useFilters(
  models: PricingModel[],
  integrationProfiles: IntegrationProfile[] = []
) {
  const search: PricingSearch = useSearch({ from: '/_public/pricing/' })
  const navigate = useNavigate({ from: '/pricing/' })

  const searchInput = search.search || ''
  const sortBy = search.sort || SORT_OPTIONS.NAME
  const vendorFilter = search.vendor || FILTER_ALL
  const capabilityFilter = search.capability || FILTER_ALL
  const endpointTypeFilter = search.endpointType || FILTER_ALL
  const tagFilter = search.tag || FILTER_ALL

  const updateFilters = useCallback(
    (updates: PricingSearch) => {
      const next: Record<string, string | undefined> = {
        ...search,
        ...updates,
      }
      for (const key of Object.keys(next)) {
        if (!next[key] || next[key] === FILTER_ALL) delete next[key]
      }
      void navigate({ search: next as PricingSearch, replace: true })
    },
    [navigate, search]
  )

  const setSearchInput = useCallback(
    (v: string) => updateFilters({ search: v }),
    [updateFilters]
  )
  const setSortBy = useCallback(
    (v: string) =>
      updateFilters({ sort: v === SORT_OPTIONS.NAME ? undefined : v }),
    [updateFilters]
  )
  const setVendorFilter = useCallback(
    (v: string) => updateFilters({ vendor: v }),
    [updateFilters]
  )
  const setCapabilityFilter = useCallback(
    (v: string) => updateFilters({ capability: v }),
    [updateFilters]
  )
  const setEndpointTypeFilter = useCallback(
    (v: string) => updateFilters({ endpointType: v }),
    [updateFilters]
  )
  const setTagFilter = useCallback(
    (v: string) => updateFilters({ tag: v }),
    [updateFilters]
  )

  const availableTags = useMemo(() => extractAllTags(models), [models])

  const filteredModels = useMemo(
    () =>
      filterAndSortModels(models, {
        search: searchInput,
        vendor: vendorFilter,
        capability: capabilityFilter,
        endpointType: endpointTypeFilter,
        integrationProfiles,
        tag: tagFilter,
        sortBy,
      }),
    [
      models,
      searchInput,
      vendorFilter,
      capabilityFilter,
      endpointTypeFilter,
      integrationProfiles,
      tagFilter,
      sortBy,
    ]
  )

  const activeFilterCount = [
    vendorFilter,
    capabilityFilter,
    endpointTypeFilter,
    tagFilter,
  ].filter((value) => value !== FILTER_ALL).length

  const clearFilters = useCallback(() => {
    updateFilters({
      vendor: undefined,
      capability: undefined,
      endpointType: undefined,
      tag: undefined,
    })
  }, [updateFilters])

  const clearSearch = useCallback(() => {
    updateFilters({ search: undefined })
  }, [updateFilters])

  return {
    search,
    searchInput,
    sortBy,
    vendorFilter,
    capabilityFilter,
    endpointTypeFilter,
    tagFilter,
    setSearchInput,
    setSortBy,
    setVendorFilter,
    setCapabilityFilter,
    setEndpointTypeFilter,
    setTagFilter,
    filteredModels,
    hasActiveFilters: activeFilterCount > 0,
    activeFilterCount,
    availableTags,
    clearFilters,
    clearSearch,
  }
}
