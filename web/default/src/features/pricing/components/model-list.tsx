import { Link } from '@tanstack/react-router'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChevronLeft, ChevronRight } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { ModelBrandIcon } from '@/features/playground/components/catalog/model-brand-icon'
import { cn } from '@/lib/utils'

import { DEFAULT_PRICING_PAGE_SIZE } from '../constants'
import type { PricingSearch } from '../hooks/use-filters'
import { getModelFeatures } from '../lib/capabilities'
import { formatTokenCount } from '../lib/model-helpers'
import {
  formatPrice,
  formatSavings,
  getOfficialRequestPrice,
  getRequestUnit,
  getTokenPrices,
  requestUnitLabelKey,
} from '../lib/price'
import type { PricingModel } from '../types'
import { ModelFeatureChips } from './model-feature-chips'

/** Column template shared by the header and every row (sm and up). */
const ROW_GRID =
  'sm:grid-cols-[minmax(0,2fr)_4.5rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem] lg:grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_4.5rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem]'

/** Capability icons that fit next to the prices on a phone row. */
const MOBILE_FEATURE_LIMIT = 4

function OfficialPrice(props: { value: number | null; className?: string }) {
  const { t } = useTranslation()
  if (props.value == null) return null
  return (
    <s
      title={t('Official price')}
      className={cn(
        'text-muted-foreground text-2xs block tabular-nums',
        props.className
      )}
    >
      <span className='sr-only'>{t('Official price')}: </span>
      {formatPrice(props.value)}
    </s>
  )
}

function PriceCell(props: {
  price: number | null
  official: number | null
  className?: string
}) {
  return (
    <div className={cn('min-w-0 text-right', props.className)}>
      <span className='text-foreground block truncate text-sm font-semibold tabular-nums'>
        {formatPrice(props.price)}
      </span>
      <OfficialPrice value={props.official} />
    </div>
  )
}

/** Desktop price columns: input and output, or one request price. */
function DesktopPrices(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const model = props.model

  if (model.billing_mode === 'per_request') {
    return (
      <div className='hidden min-w-0 text-right sm:col-span-2 sm:block'>
        <span className='text-foreground text-sm font-semibold tabular-nums'>
          {formatPrice(model.request_price)}
        </span>
        <span className='text-muted-foreground ml-1 text-xs'>
          {t(requestUnitLabelKey(getRequestUnit(model)))}
        </span>
        <OfficialPrice value={getOfficialRequestPrice(model)} />
      </div>
    )
  }

  const prices = getTokenPrices(model)
  if (prices.input == null && prices.output == null) {
    return (
      <div className='text-muted-foreground hidden text-right text-xs sm:col-span-2 sm:block'>
        {t('Tiered')}
      </div>
    )
  }
  return (
    <>
      <PriceCell
        price={prices.input}
        official={model.official?.input_price ?? null}
        className='hidden sm:block'
      />
      <PriceCell
        price={prices.output}
        official={model.official?.output_price ?? null}
        className='hidden sm:block'
      />
    </>
  )
}

/** Phone summary line: prices in one truncating run. */
function MobilePrices(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const model = props.model

  if (model.billing_mode === 'per_request') {
    return (
      <span className='truncate'>
        <span className='text-foreground font-semibold'>
          {formatPrice(model.request_price)}
        </span>{' '}
        {t(requestUnitLabelKey(getRequestUnit(model)))}
      </span>
    )
  }

  const prices = getTokenPrices(model)
  if (prices.input == null && prices.output == null) {
    return <span className='truncate'>{t('Tiered')}</span>
  }
  return (
    <span className='truncate'>
      {t('Input')}{' '}
      <span className='text-foreground font-semibold'>
        {formatPrice(prices.input)}
      </span>
      {' · '}
      {t('Output')}{' '}
      <span className='text-foreground font-semibold'>
        {formatPrice(prices.output)}
      </span>{' '}
      /1M
    </span>
  )
}

const ModelRow = memo(function ModelRow(props: {
  model: PricingModel
  search: PricingSearch
}) {
  const { t } = useTranslation()
  const model = props.model
  const title = model.display_name?.trim() || model.model_name
  const features = getModelFeatures(model)
  const context = formatTokenCount(model.context_length)
  const savings = formatSavings(model.savings_percent)

  return (
    <li>
      <Link
        to='/pricing/$modelId'
        params={{ modelId: model.model_name }}
        search={props.search}
        className={cn(
          'hover:bg-accent/60 focus-visible:ring-ring grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset sm:px-4',
          ROW_GRID
        )}
      >
        <div className='flex min-w-0 items-center gap-3'>
          <span className='bg-card ring-border/60 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1'>
            <ModelBrandIcon
              modelName={model.model_name}
              icon={model.icon}
              vendorIcon={model.vendor_icon}
              size={18}
            />
          </span>
          <div className='min-w-0'>
            <div className='flex min-w-0 items-center gap-1.5'>
              <span
                className='text-foreground truncate text-sm font-semibold'
                title={title}
              >
                {title}
              </span>
              {model.billing_mode === 'tiered' && (
                <span className='bg-warning-subtle text-warning-subtle-foreground text-3xs shrink-0 rounded-full px-1.5 py-px font-medium'>
                  {t('Tiered')}
                </span>
              )}
            </div>
            <div className='text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs'>
              <span className='truncate font-mono' title={model.model_name}>
                {model.model_name}
              </span>
              {model.vendor_name && (
                <span className='hidden shrink-0 sm:inline'>
                  · {model.vendor_name}
                </span>
              )}
            </div>
            <ModelFeatureChips
              features={features}
              iconOnly
              className='mt-1 hidden sm:flex lg:hidden'
            />
          </div>
        </div>

        <ModelFeatureChips features={features} className='hidden lg:flex' />

        <span className='text-muted-foreground hidden text-right text-sm tabular-nums sm:block'>
          {context || '—'}
        </span>

        <DesktopPrices model={model} />

        <span
          className='text-success text-right text-sm font-semibold tabular-nums'
          title={
            savings
              ? t('{{percent}}% below official price', {
                  percent: Math.round(model.savings_percent ?? 0),
                })
              : undefined
          }
        >
          {savings ?? <span className='text-muted-foreground'>—</span>}
        </span>

        <div className='text-muted-foreground col-span-2 flex min-w-0 items-center justify-between gap-3 text-xs tabular-nums sm:hidden'>
          <MobilePrices model={model} />
          <span className='flex shrink-0 items-center gap-2'>
            {context && <span>{context}</span>}
            {features.length > 0 && (
              <ModelFeatureChips
                features={features.slice(0, MOBILE_FEATURE_LIMIT)}
                iconOnly
                className='flex-nowrap'
              />
            )}
          </span>
        </div>
      </Link>
    </li>
  )
})

export interface ModelListProps {
  models: PricingModel[]
  /** Current list filters, carried to the detail page for "Back". */
  search: PricingSearch
}

/**
 * Dense comparison list: one row per model with capabilities, context,
 * prices against the official price, and savings. Remount it (via `key`)
 * when filters change so paging starts over.
 */
export function ModelList(props: ModelListProps) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const totalPages = Math.max(
    1,
    Math.ceil(props.models.length / DEFAULT_PRICING_PAGE_SIZE)
  )
  const currentPage = Math.min(page, totalPages)
  const start = (currentPage - 1) * DEFAULT_PRICING_PAGE_SIZE
  const pageModels = props.models.slice(
    start,
    start + DEFAULT_PRICING_PAGE_SIZE
  )

  return (
    <div className='space-y-4'>
      <div className='bg-card ring-border overflow-hidden rounded-2xl shadow-xs ring-1'>
        <div
          className={cn(
            'bg-table-header text-muted-foreground hidden items-end gap-x-4 border-b px-4 py-2 text-xs font-medium sm:grid',
            ROW_GRID
          )}
        >
          <span>{t('Model')}</span>
          <span className='hidden lg:block'>{t('Capabilities')}</span>
          <span className='text-right'>{t('Context')}</span>
          <span className='text-right'>
            {t('Input')} <span className='text-3xs'>/1M</span>
          </span>
          <span className='text-right'>
            {t('Output')} <span className='text-3xs'>/1M</span>
          </span>
          <span className='text-right'>{t('Savings')}</span>
        </div>
        <ul className='divide-border/70 divide-y'>
          {pageModels.map((model) => (
            <ModelRow
              key={model.id ?? model.model_name}
              model={model}
              search={props.search}
            />
          ))}
        </ul>
      </div>

      {totalPages > 1 && (
        <nav className='text-muted-foreground flex flex-col items-center justify-between gap-3 text-sm sm:flex-row'>
          <p>
            {t('Page {{current}} of {{total}}', {
              current: currentPage,
              total: totalPages,
            })}
          </p>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              className='gap-1.5'
            >
              <ChevronLeft className='size-4' />
              {t('Previous page')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
              className='gap-1.5'
            >
              {t('Next page')}
              <ChevronRight className='size-4' />
            </Button>
          </div>
        </nav>
      )}
    </div>
  )
}
