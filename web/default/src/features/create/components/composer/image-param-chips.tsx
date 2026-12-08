import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ChevronDown,
  FileImage,
  Gauge,
  Layers,
  Scan,
  SquareDashed,
} from '@/components/icons'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  AspectGlyph,
  ParamChip,
  TogglePill,
} from '@/features/playground/components/composer/param-chip'
import {
  IMAGE_COUNTS,
  IMAGE_QUALITIES,
  IMAGE_SIZES,
  imageQualityLabelKey,
} from '@/features/playground/lib/studio/generation-options'
import {
  imagePixelSizeLabel,
  imageResolutionLabel,
} from '@/features/playground/lib/studio/image-capabilities'
import {
  isGeminiImageModel,
  legacyGptImageQuality,
} from '@/features/playground/lib/studio/image-request-schema'
import { cn } from '@/lib/utils'

import { useImageOptions } from '../../hooks/use-image-options'
import {
  VisualAspectRatioGrid,
  type VisualAspectOption,
} from '../settings/visual-controls'

function sizeChipLabel(size: string, t: (key: string) => string): string {
  if (size === 'auto') return t('Auto')
  return imagePixelSizeLabel(size).split(' · ')[0] ?? size
}

function AspectRatioGridChip(props: {
  ariaLabel: string
  valueLabel: string
  value: string
  options: VisualAspectOption[]
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={props.ariaLabel}
        title={props.ariaLabel}
        className={cn(
          'border-border/80 bg-background/70 text-foreground/85 inline-flex h-8 shrink-0 touch-manipulation items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
          'hover:border-border hover:text-foreground focus-visible:ring-ring transition-colors outline-none focus-visible:ring-2',
          open && 'border-primary/50 text-foreground'
        )}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className='flex items-center justify-center'>
          <AspectGlyph size={props.value} />
        </span>
        <span className='max-w-24 truncate tabular-nums'>
          {props.valueLabel}
        </span>
        <ChevronDown
          className={cn(
            'text-muted-foreground size-3 transition-transform',
            open && 'rotate-180'
          )}
          aria-hidden='true'
        />
      </PopoverTrigger>
      <PopoverContent
        align='start'
        side='top'
        sideOffset={8}
        className='w-72 p-2.5'
        onPointerDown={(event) => event.stopPropagation()}
      >
        <p className='text-muted-foreground text-2xs mb-2 font-medium'>
          {props.ariaLabel}
        </p>
        <VisualAspectRatioGrid
          ariaLabel={props.ariaLabel}
          columns={props.options.length <= 3 ? 3 : 4}
          value={props.value}
          options={props.options}
          onChange={(next) => {
            props.onChange(next)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Inline image parameters for the composer, per the model capabilities. */
export function ImageParamChips() {
  const { t } = useTranslation()
  const state = useImageOptions()
  const capabilities = state.capabilities
  const options = state.options
  const aspectMode = capabilities?.sizeMode === 'aspect'
  const pixelMode = capabilities?.sizeMode === 'pixels'
  const legacy = !capabilities && !isGeminiImageModel(state.model)

  let sizes: string[] = []
  if (pixelMode) sizes = capabilities.sizes
  else if (legacy) sizes = [...IMAGE_SIZES]
  const currentSize = options?.size ?? state.normalized.imageSize

  let qualities: string[] = []
  if (capabilities) qualities = capabilities.qualities
  else if (legacy) qualities = [...IMAGE_QUALITIES]
  const currentQuality =
    options?.quality ?? legacyGptImageQuality(state.normalized.imageQuality)

  return (
    <>
      {aspectMode && options?.aspectRatio && (
        <AspectRatioGridChip
          ariaLabel={t('Aspect ratio')}
          valueLabel={
            options.aspectRatio === 'auto' ? t('Auto') : options.aspectRatio
          }
          value={options.aspectRatio}
          onChange={(value) => state.update('imageAspectRatio', value)}
          options={capabilities.aspectRatios.map((ratio) => ({
            value: ratio,
            label: ratio === 'auto' ? t('Auto') : ratio,
            glyphSize: ratio,
          }))}
        />
      )}
      {aspectMode && capabilities.resolutions.length > 1 && (
        <ParamChip
          icon={<Scan />}
          ariaLabel={t('Resolution')}
          valueLabel={imageResolutionLabel(options?.resolution ?? '')}
          value={options?.resolution ?? ''}
          onChange={(value) => state.update('imageResolution', value)}
          options={capabilities.resolutions.map((resolution) => ({
            value: resolution,
            label: imageResolutionLabel(resolution),
          }))}
        />
      )}
      {sizes.length > 0 && (
        <AspectRatioGridChip
          ariaLabel={t('Image size')}
          valueLabel={sizeChipLabel(currentSize, t)}
          value={currentSize}
          onChange={(value) => state.update('imageSize', value)}
          options={sizes.map((size) => ({
            value: size,
            label: sizeChipLabel(size, t),
            hint: size === 'auto' ? t('Auto') : imagePixelSizeLabel(size),
            glyphSize: size,
          }))}
        />
      )}
      <ParamChip
        icon={<Layers />}
        ariaLabel={t('Images per prompt')}
        valueLabel={`×${state.normalized.imageCount}`}
        value={String(state.normalized.imageCount)}
        onChange={(value) => state.update('imageCount', Number(value))}
        options={IMAGE_COUNTS.map((count) => ({
          value: String(count),
          label: t('{{count}} images', { count }),
        }))}
      />
      {qualities.length > 1 && (
        <ParamChip
          icon={<Gauge />}
          ariaLabel={t('Image quality')}
          valueLabel={t(imageQualityLabelKey(currentQuality))}
          value={currentQuality}
          onChange={(value) => state.update('imageQuality', value)}
          options={qualities.map((quality) => ({
            value: quality,
            label: t(imageQualityLabelKey(quality)),
          }))}
        />
      )}
      {pixelMode && capabilities.backgrounds.includes('transparent') && (
        <TogglePill
          icon={<SquareDashed />}
          label={t('Transparent')}
          title={t('Transparent background (PNG or WebP)')}
          active={options?.background === 'transparent'}
          onToggle={() =>
            state.update(
              'imageBackground',
              options?.background === 'transparent' ? 'auto' : 'transparent'
            )
          }
        />
      )}
      {pixelMode && capabilities.outputFormats.length > 1 && (
        <ParamChip
          icon={<FileImage />}
          ariaLabel={t('Output format')}
          valueLabel={(options?.outputFormat ?? 'png').toUpperCase()}
          value={options?.outputFormat ?? 'png'}
          onChange={(value) => state.update('imageOutputFormat', value)}
          options={capabilities.outputFormats.map((format) => ({
            value: format,
            label: format.toUpperCase(),
            disabled:
              options?.background === 'transparent' && format === 'jpeg',
            hint:
              options?.background === 'transparent' && format === 'jpeg'
                ? t('JPEG has no transparency')
                : undefined,
          }))}
        />
      )}
    </>
  )
}
