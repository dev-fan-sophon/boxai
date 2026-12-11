import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Search } from '@/components/icons'
import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-enter'
import { Button } from '@/components/ui/button'
import { BrandGlow } from '@/features/home/components/marketing'
import { useSeo } from '@/hooks/use-page-seo'

import { LoadingSkeleton, ModelList, PricingToolbar } from './components'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'

const PAGE_CLASS =
  'relative mx-auto w-full max-w-[1800px] px-4 pt-24 pb-10 sm:px-6 sm:pt-28 sm:pb-16 xl:px-8'

export function Pricing() {
  const { t } = useTranslation()
  useSeo(
    useMemo(
      () => ({
        title: t('Model Pricing'),
        description: t(
          'BoxAI model pricing on you-box.com — compare token prices, capabilities, and billing modes across providers on the unified AI API gateway.'
        ),
        path: '/pricing',
      }),
      [t]
    )
  )

  const { models, vendors, integrationProfiles, isLoading } = usePricingData()
  const filters = useFilters(models, integrationProfiles)

  const vendorCount = useMemo(
    () =>
      new Set(models.map((model) => model.vendor_name?.trim()).filter(Boolean))
        .size,
    [models]
  )

  if (isLoading) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className={PAGE_CLASS}>
          <LoadingSkeleton />
        </div>
      </PublicLayout>
    )
  }

  const hasSearch = filters.searchInput.trim().length > 0
  const clearAll = () => {
    filters.clearFilters()
    filters.clearSearch()
  }

  return (
    <PublicLayout showMainContainer={false}>
      <div className='relative'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-x-0 top-0 h-[28rem] overflow-hidden'
        >
          <BrandGlow className='opacity-70' />
        </div>
        <PageTransition className={PAGE_CLASS}>
          <main className='min-w-0 space-y-5'>
            <header className='flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-2'>
              <div className='max-w-2xl min-w-0'>
                <h1 className='text-foreground text-2xl font-semibold tracking-tight sm:text-3xl'>
                  {t('Model Hub')}
                </h1>
                <p className='text-muted-foreground mt-2 text-sm leading-relaxed text-pretty sm:text-base'>
                  {t(
                    'Compare each model with its official price, check what it can do, and see how to connect.'
                  )}
                </p>
              </div>
              {models.length > 0 && (
                <dl className='flex shrink-0 items-center gap-6'>
                  <div className='flex flex-col-reverse'>
                    <dt className='text-muted-foreground text-xs'>
                      {t('Models')}
                    </dt>
                    <dd className='text-xl font-semibold tracking-tight tabular-nums'>
                      {models.length}
                    </dd>
                  </div>
                  <div className='flex flex-col-reverse'>
                    <dt className='text-muted-foreground text-xs'>
                      {t('Providers')}
                    </dt>
                    <dd className='text-xl font-semibold tracking-tight tabular-nums'>
                      {vendorCount}
                    </dd>
                  </div>
                </dl>
              )}
            </header>

            <PricingToolbar
              filteredCount={filters.filteredModels.length}
              totalCount={models.length}
              searchValue={filters.searchInput}
              onSearchChange={filters.setSearchInput}
              onSearchClear={filters.clearSearch}
              sortBy={filters.sortBy}
              onSortChange={filters.setSortBy}
              vendorFilter={filters.vendorFilter}
              capabilityFilter={filters.capabilityFilter}
              endpointTypeFilter={filters.endpointTypeFilter}
              tagFilter={filters.tagFilter}
              onVendorChange={filters.setVendorFilter}
              onCapabilityChange={filters.setCapabilityFilter}
              onEndpointTypeChange={filters.setEndpointTypeFilter}
              onTagChange={filters.setTagFilter}
              vendors={vendors}
              tags={filters.availableTags}
              models={models}
              integrationProfiles={integrationProfiles}
              hasActiveFilters={filters.hasActiveFilters}
              activeFilterCount={filters.activeFilterCount}
              onClearFilters={filters.clearFilters}
            />

            {filters.filteredModels.length === 0 ? (
              <EmptyState
                className='min-h-[320px]'
                icon={Search}
                title={t('No models found')}
                description={
                  hasSearch
                    ? t(
                        'No results for "{{query}}". Try adjusting your search or filters.',
                        { query: filters.searchInput }
                      )
                    : t('No models match your current filters.')
                }
                action={
                  (filters.hasActiveFilters || hasSearch) && (
                    <Button variant='outline' size='sm' onClick={clearAll}>
                      {t('Clear all filters')}
                    </Button>
                  )
                }
              />
            ) : (
              <ModelList
                // Paging starts over whenever the filters or sort change.
                key={JSON.stringify(filters.search)}
                models={filters.filteredModels}
                search={filters.search}
              />
            )}
          </main>
        </PageTransition>
      </div>
    </PublicLayout>
  )
}
