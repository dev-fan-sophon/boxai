import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CurrencyToggle } from '@/components/currency-toggle'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { ArrowUpDown, Check, Filter, X } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { FILTER_ALL, getSortLabels, type SortOption } from '../constants'
import {
  MODEL_FEATURE_LABEL_KEYS,
  type ModelFeature,
} from '../lib/capabilities'
import { PricingSidebar, type PricingSidebarProps } from './pricing-sidebar'
import { SearchBar } from './search-bar'
import { VendorPills } from './vendor-pills'

export interface PricingToolbarProps extends Omit<
  PricingSidebarProps,
  'className'
> {
  filteredCount: number
  totalCount: number
  searchValue: string
  onSearchChange: (value: string) => void
  onSearchClear: () => void
  sortBy: string
  onSortChange: (value: string) => void
  activeFilterCount: number
}

export function PricingToolbar(props: PricingToolbarProps) {
  const { t } = useTranslation()
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const sortLabels = getSortLabels(t)
  const activeFilters = [
    props.vendorFilter !== FILTER_ALL && {
      label: `${t('Vendor')}: ${props.vendorFilter}`,
      clear: () => props.onVendorChange(FILTER_ALL),
    },
    props.capabilityFilter !== FILTER_ALL && {
      label: t(
        MODEL_FEATURE_LABEL_KEYS[props.capabilityFilter as ModelFeature] ??
          props.capabilityFilter
      ),
      clear: () => props.onCapabilityChange(FILTER_ALL),
    },
    props.endpointTypeFilter !== FILTER_ALL && {
      label: `${t('Protocol')}: ${props.endpointTypeFilter}`,
      clear: () => props.onEndpointTypeChange(FILTER_ALL),
    },
    props.tagFilter !== FILTER_ALL && {
      label: `${t('Tag')}: ${props.tagFilter}`,
      clear: () => props.onTagChange(FILTER_ALL),
    },
  ].filter(Boolean) as Array<{ label: string; clear: () => void }>

  const vendorsWithModels = props.vendors.filter((vendor) =>
    props.models.some((model) => model.vendor_name === vendor.name)
  )
  const showResultRow =
    activeFilters.length > 0 || props.searchValue.trim().length > 0
  const filterBadge = props.activeFilterCount > 0 && (
    <Badge className='text-3xs size-5 justify-center p-0'>
      {props.activeFilterCount}
    </Badge>
  )

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <SearchBar
          value={props.searchValue}
          onChange={props.onSearchChange}
          onClear={props.onSearchClear}
          placeholder={t('Search service name, tags, source...')}
          size='sm'
          className='min-w-0 flex-1'
        />

        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='gap-1.5'
                />
              }
            >
              <ArrowUpDown className='size-3.5' aria-hidden='true' />
              <span className='max-w-40 truncate'>
                {sortLabels[props.sortBy as SortOption] ?? t('Sort')}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-52'>
              {Object.entries(sortLabels).map(([value, label]) => (
                <DropdownMenuItem
                  key={value}
                  onClick={() => props.onSortChange(value)}
                  className='gap-2'
                >
                  <Check
                    className={cn(
                      'size-4 shrink-0',
                      props.sortBy === value ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setMobileFiltersOpen(true)}
            className='gap-1.5 md:hidden'
          >
            <Filter className='size-4' />
            {t('Filter')}
            {filterBadge}
          </Button>

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='hidden gap-1.5 md:inline-flex'
                />
              }
            >
              <Filter className='size-4' />
              {t('Filter')}
              {filterBadge}
            </PopoverTrigger>
            <PopoverContent
              align='end'
              className='max-h-[70vh] w-[420px] overflow-y-auto p-0'
            >
              <PricingSidebar {...props} className='border-0 shadow-none' />
            </PopoverContent>
          </Popover>

          <CurrencyToggle />
        </div>
      </div>

      {vendorsWithModels.length > 0 && (
        <VendorPills
          vendors={vendorsWithModels}
          value={props.vendorFilter}
          onChange={props.onVendorChange}
        />
      )}

      {showResultRow && (
        <div
          className='flex flex-wrap items-center gap-1.5'
          aria-label={t('Active filters')}
        >
          {activeFilters.map((filter) => (
            <button
              key={filter.label}
              type='button'
              onClick={filter.clear}
              className='bg-muted text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs'
            >
              {filter.label}
              <X className='size-3' />
            </button>
          ))}
          {activeFilters.length > 0 && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={props.onClearFilters}
              className='h-7 text-xs'
            >
              {t('Clear all')}
            </Button>
          )}
          <span className='text-muted-foreground ml-auto text-xs'>
            <span className='text-foreground font-semibold tabular-nums'>
              {props.filteredCount.toLocaleString(getCurrentIntlLocale())}
            </span>
            {' / '}
            {props.totalCount.toLocaleString(getCurrentIntlLocale())}{' '}
            {props.filteredCount === 1 ? t('model') : t('models')}
          </span>
        </div>
      )}

      <Sheet open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
        <SheetContent
          side='right'
          className={sideDrawerContentClassName('sm:max-w-md')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle>{t('Filter')}</SheetTitle>
            <SheetDescription>
              {t('Filter models by provider, capability, protocol, and tags.')}
            </SheetDescription>
          </SheetHeader>
          <div className={sideDrawerFormClassName('gap-0')}>
            <PricingSidebar
              {...props}
              className='border-0 bg-transparent p-0 shadow-none'
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
