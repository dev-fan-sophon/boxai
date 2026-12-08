import { useTranslation } from 'react-i18next'

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  RefreshCw,
  RotateCcw,
  Sparkles,
  ZoomIn,
  ZoomOut,
  type IconComponent,
} from '@/components/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AspectGlyph } from '@/features/playground/components/composer/param-chip'
import { VIDEO_CAMERA_CONTROLS } from '@/features/playground/lib/studio/video-capabilities'
import { cn } from '@/lib/utils'

export type StyledSelectOption = {
  value: string
  label: string
  disabled?: boolean
}

/**
 * Unified non-native Select control for Studio settings so dropdown menus
 * match dark/light gallery styling identically across platforms.
 */
export function StyledSelect(props: {
  id?: string
  ariaLabel?: string
  value: string
  options: StyledSelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  className?: string
}) {
  const { t } = useTranslation()
  const activeOption = props.options.find((opt) => opt.value === props.value)

  return (
    <Select
      value={props.value}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next)
      }}
    >
      <SelectTrigger
        id={props.id}
        size='sm'
        aria-label={props.ariaLabel}
        className={cn('w-full', props.className)}
      >
        <SelectValue placeholder={props.placeholder ?? t('Select')}>
          {() =>
            activeOption?.label ?? (props.value || props.placeholder || '')
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {props.options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type VisualAspectOption = {
  value: string
  label: string
  glyphSize: string
  disabled?: boolean
  hint?: string
}

/**
 * Visual ratio/size radio grid with proportional aspect glyphs, shared by
 * image aspect ratios, image pixel sizes, and video aspect ratios.
 */
export function VisualAspectRatioGrid(props: {
  id?: string
  ariaLabel: string
  options: VisualAspectOption[]
  value: string | undefined
  onChange: (value: string) => void
  columns?: 3 | 4
}) {
  return (
    <div
      id={props.id}
      role='radiogroup'
      aria-label={props.ariaLabel}
      className={cn(
        'grid gap-1',
        props.columns === 3 ? 'grid-cols-3' : 'grid-cols-4'
      )}
    >
      {props.options.map((option) => {
        const selected = option.value === props.value
        return (
          <button
            key={option.value}
            type='button'
            role='radio'
            aria-checked={selected}
            disabled={option.disabled}
            title={option.hint ?? option.label}
            onClick={() => props.onChange(option.value)}
            className={cn(
              'focus-visible:ring-ring transition-ui duration-control flex h-12 flex-col items-center justify-center gap-1 rounded-lg border px-1 text-2xs font-medium tabular-nums outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-45',
              selected
                ? 'border-primary/60 bg-primary/12 text-foreground'
                : 'border-border/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            )}
          >
            <span className='flex h-4 items-center justify-center'>
              <AspectGlyph size={option.glyphSize} />
            </span>
            <span className='max-w-full truncate'>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

const CAMERA_ICON_MAP: Record<string, IconComponent> = {
  '': Sparkles,
  pan_left: ArrowLeft,
  pan_right: ArrowRight,
  tilt_up: ArrowUp,
  tilt_down: ArrowDown,
  zoom_in: ZoomIn,
  zoom_out: ZoomOut,
  orbit_left: RotateCcw,
  orbit_right: RefreshCw,
  static: Camera,
}

/** Visual directional grid for video camera motion presets. */
export function VideoCameraGrid(props: {
  id?: string
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()

  return (
    <div
      id={props.id}
      role='radiogroup'
      aria-label={t('Camera control')}
      className='grid grid-cols-3 gap-1'
    >
      {VIDEO_CAMERA_CONTROLS.map((control) => {
        const selected = props.value === control.value
        const Icon = CAMERA_ICON_MAP[control.value] ?? Camera
        return (
          <button
            key={control.value || '__auto'}
            type='button'
            role='radio'
            aria-checked={selected}
            onClick={() => props.onChange(control.value)}
            className={cn(
              'focus-visible:ring-ring transition-ui duration-control flex h-11 flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 text-center outline-none focus-visible:ring-2',
              selected
                ? 'border-primary/60 bg-primary/12 text-foreground'
                : 'border-border/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            )}
          >
            <Icon
              className={cn('size-3.5', selected && 'text-primary')}
              aria-hidden='true'
            />
            <span className='text-3xs max-w-full truncate font-medium'>
              {t(control.labelKey)}
            </span>
          </button>
        )
      })}
    </div>
  )
}
