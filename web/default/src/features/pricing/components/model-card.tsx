import { Link } from '@tanstack/react-router'
import { memo, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AudioLines,
  Brain,
  Eye,
  Film,
  Layers,
  Play,
  type IconComponent,
} from '@/components/icons'
import { ModelBrandIcon } from '@/features/playground/components/catalog/model-brand-icon'
import { getModelModality } from '@/features/playground/lib/studio/model-modality'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { MULTI_GROUP_ENABLED } from '@/lib/multi-group'
import { cn } from '@/lib/utils'

import { DEFAULT_TOKEN_UNIT } from '../constants'
import {
  getDynamicDisplayGroupRatio,
  getDynamicPricingSummary,
} from '../lib/dynamic-price'
import {
  getGroupSavingsPercent,
  isPerSecondVideoModel,
  isTokenBasedModel,
} from '../lib/model-helpers'
import { canTryModel } from '../lib/playground-eligibility'
import { formatPrice, formatRequestPrice } from '../lib/price'
import type { PricingModel, TokenUnit } from '../types'
import { ModelPriceRows, type ModelPriceRowItem } from './model-price-rows'

export interface ModelCardProps {
  model: PricingModel
  onClick: () => void
  tokenUnit?: TokenUnit
  selectedGroup?: string
}

function isRecentlyReleased(model: PricingModel): boolean {
  const raw = model.release_date
  if (!raw) return false
  const ts = Date.parse(raw)
  if (!Number.isFinite(ts)) return false
  const days = (Date.now() - ts) / (1000 * 60 * 60 * 24)
  return days >= 0 && days <= 30
}

function formatDiscountPercent(value: number): string {
  if (Number.isInteger(value)) return String(value)
  const tenths = Math.round(value * 10) / 10
  if (Math.abs(tenths - value) < 1e-9) {
    return value.toFixed(1)
  }
  return value.toFixed(2)
}

function formatCompactTokenCount(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    return `${new Intl.NumberFormat(getCurrentIntlLocale(), { maximumFractionDigits: 1 }).format(tokens / 1_000_000)}M`
  }
  if (tokens >= 1_000) {
    return `${new Intl.NumberFormat(getCurrentIntlLocale(), { maximumFractionDigits: 1 }).format(tokens / 1_000)}K`
  }
  return new Intl.NumberFormat(getCurrentIntlLocale(), {
    maximumFractionDigits: 1,
  }).format(tokens)
}

type MetaChip = {
  key: string
  icon: IconComponent
  label: string
  title?: string
}

/** At most this many metadata chips per card so the row stays on one line. */
const MAX_META_CHIPS = 4

function collectMetaChips(
  model: PricingModel,
  t: (key: string) => string
): MetaChip[] {
  const chips: MetaChip[] = []
  const contextLabel = formatCompactTokenCount(model.context_length)
  if (contextLabel) {
    chips.push({
      key: 'context',
      icon: Layers,
      label: contextLabel,
      title: t('Context length'),
    })
  }
  const capabilities = new Set(
    (model.capabilities ?? []).map((item) => item.trim().toLowerCase())
  )
  const inputModalities = new Set(
    (model.input_modalities ?? []).map((item) => item.trim().toLowerCase())
  )
  if (capabilities.has('vision') || inputModalities.has('image')) {
    chips.push({ key: 'vision', icon: Eye, label: t('Vision') })
  }
  if (capabilities.has('reasoning')) {
    chips.push({ key: 'reasoning', icon: Brain, label: t('Reasoning') })
  }
  if (inputModalities.has('audio')) {
    chips.push({ key: 'audio', icon: AudioLines, label: t('Audio') })
  }
  if (inputModalities.has('video')) {
    chips.push({ key: 'video', icon: Film, label: t('Video') })
  }
  return chips.slice(0, MAX_META_CHIPS)
}

/** Chat models open in the playground; media models in their creation tool. */
function tryLinkFor(model: PricingModel) {
  const modality = getModelModality(model)
  if (modality === 'chat') {
    return { to: '/playground', search: { model: model.model_name } } as const
  }
  return {
    to: '/studio/$tool',
    params: { tool: modality },
    search: { model: model.model_name },
  } as const
}

/**
 * Compact Model Hub card: identity, metadata chips, price footer.
 * Tags, description, groups, availability, and integration live in details.
 */
export const ModelCard = memo(function ModelCard(props: ModelCardProps) {
  const { t } = useTranslation()
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const isTokenBased = isTokenBasedModel(props.model)
  const isNew = isRecentlyReleased(props.model)
  const title = props.model.display_name || props.model.model_name
  const canTry = canTryModel(props.model)
  const metaChips = collectMetaChips(props.model, t)

  const modelId = props.model.model_name
  const showsModelId = Boolean(modelId) && modelId !== title
  const subtitle = showsModelId ? modelId : props.model.vendor_name?.trim()

  const isDynamicPricing =
    props.model.billing_mode === 'tiered_expr' &&
    Boolean(props.model.billing_expr)
  const dynamicSummary = isDynamicPricing
    ? getDynamicPricingSummary(props.model, {
        tokenUnit,
        groupRatioMultiplier: getDynamicDisplayGroupRatio(
          props.model,
          props.selectedGroup
        ),
      })
    : null

  const savingsPercent = getGroupSavingsPercent(
    props.model,
    props.selectedGroup
  )
  const officialDiscount =
    typeof props.model.official_discount === 'number' &&
    props.model.official_discount > 0 &&
    props.model.official_discount < 100
      ? Number(props.model.official_discount.toFixed(2))
      : null
  const cornerDiscount =
    officialDiscount ?? (MULTI_GROUP_ENABLED ? savingsPercent : null)
  let cornerDiscountTitle: string | undefined
  if (officialDiscount != null) {
    cornerDiscountTitle = t('{{percent}}% below official price', {
      percent: formatDiscountPercent(officialDiscount),
    })
  } else if (MULTI_GROUP_ENABLED && savingsPercent != null) {
    cornerDiscountTitle = t('Group {{percent}}% off', {
      percent: savingsPercent,
    })
  }

  let priceLine: ReactNode
  if (dynamicSummary) {
    if (dynamicSummary.isSpecialExpression) {
      priceLine = (
        <span className='text-warning-subtle-foreground text-xs'>
          {t('Special billing expression')}
        </span>
      )
    } else if (dynamicSummary.entries.length > 0) {
      const priceItems = dynamicSummary.entries.map(
        (entry): ModelPriceRowItem => {
          let tone: ModelPriceRowItem['tone'] = 'default'
          if (entry.key === 'p') tone = 'input'
          else if (entry.key === 'c') tone = 'output'
          else if (entry.key.startsWith('c')) tone = 'cache'
          return {
            key: entry.key,
            label: t(entry.shortLabel),
            formatted: entry.formatted,
            tone,
            emphasized: entry.key === 'p' || entry.key === 'c',
          }
        }
      )
      priceLine = (
        <>
          <div className='text-muted-foreground mb-2 text-xs'>
            {t('Dynamic Pricing')}
          </div>
          <ModelPriceRows
            items={priceItems}
            unitSuffix={tokenUnit === 'K' ? '/1K' : '/1M'}
            minRows={3}
          />
        </>
      )
    } else {
      priceLine = (
        <span className='text-muted-foreground text-sm'>
          {t('Dynamic Pricing')}
        </span>
      )
    }
  } else if (isTokenBased) {
    const priceItems: ModelPriceRowItem[] = [
      {
        key: 'input',
        label: t('Input'),
        tone: 'input',
        emphasized: true,
        formatted: formatPrice(
          props.model,
          'input',
          tokenUnit,
          props.selectedGroup
        ),
      },
      {
        key: 'output',
        label: t('Output'),
        tone: 'output',
        emphasized: true,
        formatted: formatPrice(
          props.model,
          'output',
          tokenUnit,
          props.selectedGroup
        ),
      },
    ]
    if (props.model.cache_ratio != null) {
      priceItems.push({
        key: 'cache',
        label: t('Cache'),
        tone: 'cache',
        formatted: formatPrice(
          props.model,
          'cache',
          tokenUnit,
          props.selectedGroup
        ),
      })
    }
    priceLine = (
      <ModelPriceRows
        items={priceItems}
        unitSuffix={tokenUnit === 'K' ? '/1K' : '/1M'}
        minRows={3}
      />
    )
  } else {
    priceLine = (
      <ModelPriceRows
        items={[
          {
            key: 'request',
            label: isPerSecondVideoModel(props.model)
              ? t('Per second')
              : t('Per request'),
            tone: 'default',
            emphasized: true,
            formatted: formatRequestPrice(props.model, props.selectedGroup),
          },
        ]}
      />
    )
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      props.onClick()
    }
  }

  return (
    <article
      role='button'
      tabIndex={0}
      onClick={props.onClick}
      onKeyDown={handleKeyDown}
      data-card-hover='true'
      className={cn(
        'group bg-card border-border/60 hover:border-border hover:shadow-raised focus-visible:ring-ring transition-ui duration-control relative flex h-full min-w-0 cursor-pointer flex-col rounded-2xl border p-4 text-left shadow-xs sm:p-5',
        'focus-visible:ring-2 focus-visible:outline-none'
      )}
      aria-label={`${t('Details')}: ${title}`}
    >
      <div className='mb-3 flex items-start gap-3'>
        <div className='bg-background ring-border/60 flex size-10 shrink-0 items-center justify-center rounded-xl ring-1'>
          <ModelBrandIcon
            modelName={props.model.model_name}
            icon={props.model.icon}
            vendorIcon={props.model.vendor_icon}
            size={22}
          />
        </div>
        <div className='min-w-0 flex-1'>
          <h3
            className={cn(
              'text-foreground truncate text-sm leading-snug font-semibold sm:text-md',
              // 没有展示名时标题就是原始模型 ID，沿用副标题的等宽处理，
              // 避免同一种「标识符」在标题位和副标题位呈现两套字体语义
              !showsModelId && 'font-mono'
            )}
            title={title}
          >
            {title}
          </h3>
          {(subtitle || isNew) && (
            <div className='mt-0.5 flex min-w-0 items-center gap-1.5'>
              {isNew && (
                <span className='bg-primary/10 text-primary text-3xs inline-flex shrink-0 rounded-full px-1.5 py-px font-semibold'>
                  {t('NEW')}
                </span>
              )}
              {subtitle && (
                <span
                  className={cn(
                    'text-muted-foreground min-w-0 truncate text-2xs',
                    showsModelId && 'font-mono'
                  )}
                  title={subtitle}
                >
                  {subtitle}
                </span>
              )}
            </div>
          )}
        </div>
        {cornerDiscount != null && (
          <span
            className='bg-destructive-subtle text-destructive-subtle-foreground ring-destructive/20 text-2xs inline-flex shrink-0 items-center self-start rounded-full px-2 py-0.5 font-semibold tabular-nums ring-1 ring-inset'
            title={cornerDiscountTitle}
          >
            -{formatDiscountPercent(cornerDiscount)}%
          </span>
        )}
      </div>

      {metaChips.length > 0 && (
        <div className='mb-3 flex flex-wrap gap-1.5'>
          {metaChips.map((chip) => {
            const ChipIcon = chip.icon
            return (
              <span
                key={chip.key}
                className='bg-muted text-muted-foreground text-2xs inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium'
                title={chip.title}
              >
                <ChipIcon className='size-3 shrink-0' aria-hidden />
                {chip.label}
              </span>
            )
          })}
        </div>
      )}

      <div className='border-border/60 mt-auto border-t pt-3'>
        {priceLine}
        {canTry && (
          <div className='mt-3 flex'>
            <Link
              {...tryLinkFor(props.model)}
              onClick={(event) => event.stopPropagation()}
              className='text-muted-foreground hover:border-primary/40 hover:bg-primary/5 hover:text-primary transition-ui duration-control inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium'
            >
              <Play className='size-3' />
              {t('Try')}
            </Link>
          </div>
        )}
      </div>
    </article>
  )
})
