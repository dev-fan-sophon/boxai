import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Check, ChevronsUpDown } from '@/components/icons'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { ModelBrandIcon } from '@/features/playground/components/catalog/model-brand-icon'
import {
  getAudioKind,
  getModelModality,
  type AudioKind,
} from '@/features/playground/lib/studio/model-modality'
import { compareVendorNames } from '@/features/pricing/lib/model-helpers'
import type { PricingModel } from '@/features/pricing/types'
import { cn } from '@/lib/utils'
import { usePlaygroundStore } from '@/stores/playground-store'

import type { CreateTool } from '../../constants'
import {
  deriveModelBadges,
  formatModelDisplayName,
} from '../../lib/model-display'

type ModelPickerProps = {
  modality: CreateTool
  /** Audio tool: list only the models of this audio sub-tool. */
  audioKind?: AudioKind
  catalogModels: PricingModel[]
  loading: boolean
  value: string
  onChange: (modelName: string) => void
  variant?: 'pill' | 'card'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  side?: 'top' | 'bottom'
  className?: string
}

/**
 * Visual engine picker scoped to one modality: displays human-readable titles,
 * vendor filter chips, provider brand icons, and capability micro-badges.
 */
export function ModelPicker(props: ModelPickerProps) {
  const { t } = useTranslation()
  const [internalOpen, setInternalOpen] = useState(false)
  const [vendorFilter, setVendorFilter] = useState<string>('__all__')
  const available = usePlaygroundStore((state) => state.models)
  const open = props.open ?? internalOpen
  const setOpen = props.onOpenChange ?? setInternalOpen
  const variant = props.variant ?? 'pill'

  const groups = useMemo(() => {
    const availableNames = new Set(available.map((item) => item.value))
    const byVendor = new Map<string, PricingModel[]>()
    for (const model of props.catalogModels) {
      if (!availableNames.has(model.model_name)) continue
      if (getModelModality(model) !== props.modality) continue
      if (props.audioKind && getAudioKind(model) !== props.audioKind) continue
      const vendor = model.vendor_name?.trim() ?? ''
      byVendor.set(vendor, [...(byVendor.get(vendor) ?? []), model])
    }
    return [...byVendor.entries()]
      .map(([vendor, models]) => ({
        vendor,
        models: models.sort((a, b) => a.model_name.localeCompare(b.model_name)),
      }))
      .sort((a, b) => compareVendorNames(a.vendor, b.vendor))
  }, [available, props.catalogModels, props.modality, props.audioKind])

  const vendors = useMemo(
    () => groups.map((group) => group.vendor).filter(Boolean),
    [groups]
  )
  const visibleGroups =
    vendorFilter === '__all__'
      ? groups
      : groups.filter((group) => group.vendor === vendorFilter)

  const selected = props.catalogModels.find(
    (model) => model.model_name === props.value
  )
  const displayTitle = props.value
    ? formatModelDisplayName(props.value)
    : t('Select a model')
  const modelCount = groups.reduce((sum, group) => sum + group.models.length, 0)

  if (props.loading && modelCount === 0) {
    return (
      <Skeleton
        className={cn(
          variant === 'pill'
            ? 'h-8 w-40 rounded-full'
            : 'h-12 w-full rounded-xl',
          props.className
        )}
      />
    )
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setVendorFilter('__all__')
      }}
    >
      <PopoverTrigger
        render={
          <button
            type='button'
            className={cn(
              'group focus-visible:ring-ring transition-ui duration-control flex items-center text-left outline-none focus-visible:ring-2',
              variant === 'pill'
                ? 'border-border/80 bg-background/70 hover:border-border hover:bg-muted/60 h-8 max-w-52 shrink-0 gap-1.5 rounded-full border px-2.5'
                : 'border-border/70 bg-background hover:border-border hover:bg-muted/40 h-12 w-full gap-2.5 rounded-xl border px-2.5',
              open && 'border-primary/50 bg-muted/60',
              props.className
            )}
            title={props.value || t('Select a model')}
            aria-label={t('Select a model')}
          />
        }
      >
        {variant === 'pill' ? (
          <>
            <ModelBrandIcon
              modelName={props.value}
              icon={selected?.icon}
              vendorIcon={selected?.vendor_icon}
              size={15}
            />
            <span className='text-foreground min-w-0 truncate text-xs font-semibold'>
              {displayTitle}
            </span>
            <ChevronsUpDown
              className='text-muted-foreground size-3 shrink-0'
              aria-hidden='true'
            />
          </>
        ) : (
          <>
            <span className='bg-muted/60 ring-border/60 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1'>
              <ModelBrandIcon
                modelName={props.value}
                icon={selected?.icon}
                vendorIcon={selected?.vendor_icon}
                size={18}
              />
            </span>
            <span className='min-w-0 flex-1'>
              <span className='text-foreground block truncate text-sm font-semibold'>
                {displayTitle}
              </span>
              <span className='text-muted-foreground text-2xs block truncate'>
                {selected?.vendor_name ||
                  t('{{count}} models available', { count: modelCount })}
              </span>
            </span>
            <ChevronsUpDown
              className='text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-colors'
              aria-hidden='true'
            />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        align='start'
        side={props.side ?? (variant === 'pill' ? 'top' : 'bottom')}
        sideOffset={8}
        className='w-[min(26rem,calc(100vw-1.5rem))] gap-0 p-0'
      >
        <Command>
          <CommandInput placeholder={t('Search models')} />
          {vendors.length > 1 && (
            <div
              className='border-border/60 flex [scrollbar-width:none] items-center gap-1 overflow-x-auto border-b px-2.5 py-2 [&::-webkit-scrollbar]:hidden'
              role='tablist'
              aria-label={t('Filter by provider')}
            >
              <button
                type='button'
                role='tab'
                aria-selected={vendorFilter === '__all__'}
                onClick={() => setVendorFilter('__all__')}
                className={cn(
                  'text-2xs shrink-0 rounded-full px-2.5 py-0.5 font-medium transition-colors',
                  vendorFilter === '__all__'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted/60 text-muted-foreground hover:text-foreground'
                )}
              >
                {t('All')}
              </button>
              {vendors.map((vendor) => (
                <button
                  key={vendor}
                  type='button'
                  role='tab'
                  aria-selected={vendorFilter === vendor}
                  onClick={() => setVendorFilter(vendor)}
                  className={cn(
                    'text-2xs shrink-0 rounded-full px-2.5 py-0.5 font-medium whitespace-nowrap transition-colors',
                    vendorFilter === vendor
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/60 text-muted-foreground hover:text-foreground'
                  )}
                >
                  {vendor}
                </button>
              ))}
            </div>
          )}
          <CommandList className='max-h-80'>
            <CommandEmpty>{t('No models match these filters.')}</CommandEmpty>
            {visibleGroups.map((group) => (
              <CommandGroup
                key={group.vendor || '__other'}
                heading={group.vendor || t('Other providers')}
              >
                {group.models.map((model) => {
                  const badges = deriveModelBadges(model, props.modality)
                  const selectedModel = model.model_name === props.value
                  return (
                    <CommandItem
                      key={model.model_name}
                      value={`${formatModelDisplayName(model.model_name)} ${model.model_name} ${group.vendor}`}
                      onSelect={() => {
                        props.onChange(model.model_name)
                        setOpen(false)
                      }}
                      className='gap-2.5 py-2'
                    >
                      <span className='bg-muted/60 ring-border/50 flex size-7 shrink-0 items-center justify-center rounded-lg ring-1'>
                        <ModelBrandIcon
                          modelName={model.model_name}
                          icon={model.icon}
                          vendorIcon={model.vendor_icon}
                          size={15}
                        />
                      </span>
                      <span className='min-w-0 flex-1'>
                        <span className='text-foreground block truncate text-xs font-semibold'>
                          {formatModelDisplayName(model.model_name)}
                        </span>
                        <span className='text-muted-foreground text-3xs block truncate font-mono'>
                          {model.model_name}
                        </span>
                      </span>
                      {badges.length > 0 && (
                        <span className='flex shrink-0 items-center gap-1'>
                          {badges.map((badge) => (
                            <span
                              key={badge}
                              className='bg-muted text-muted-foreground text-4xs rounded px-1.5 py-0.5 font-medium'
                            >
                              {badge}
                            </span>
                          ))}
                        </span>
                      )}
                      {selectedModel && (
                        <Check
                          className='text-primary size-4 shrink-0'
                          aria-hidden='true'
                        />
                      )}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
