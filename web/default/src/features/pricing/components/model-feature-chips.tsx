import { useTranslation } from 'react-i18next'

import {
  AudioLines,
  Brain,
  Eye,
  Film,
  Image,
  Mic,
  Video,
  Wrench,
  type IconComponent,
} from '@/components/icons'
import { cn } from '@/lib/utils'

import {
  MODEL_FEATURE_LABEL_KEYS,
  type ModelFeature,
} from '../lib/capabilities'

const MODEL_FEATURE_ICONS: Record<ModelFeature, IconComponent> = {
  vision: Eye,
  tools: Wrench,
  reasoning: Brain,
  audio_input: Mic,
  video_input: Film,
  image_generation: Image,
  video_generation: Video,
  audio_generation: AudioLines,
}

/**
 * Capability chips. `iconOnly` keeps the label for screen readers and as a
 * tooltip; a muted mark stands in when the catalog lists no capability.
 */
export function ModelFeatureChips(props: {
  features: ModelFeature[]
  iconOnly?: boolean
  className?: string
}) {
  const { t } = useTranslation()

  if (props.features.length === 0) {
    return (
      <span className={cn('text-muted-foreground/70 text-xs', props.className)}>
        {t('Capabilities not listed')}
      </span>
    )
  }

  return (
    <ul className={cn('flex min-w-0 flex-wrap gap-1', props.className)}>
      {props.features.map((feature) => {
        const Icon = MODEL_FEATURE_ICONS[feature]
        const label = t(MODEL_FEATURE_LABEL_KEYS[feature])
        return (
          <li
            key={feature}
            title={label}
            className={cn(
              'bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full text-xs font-medium whitespace-nowrap',
              props.iconOnly ? 'size-6 justify-center' : 'px-2 py-0.5'
            )}
          >
            <Icon className='size-3.5 shrink-0' aria-hidden='true' />
            <span className={cn(props.iconOnly && 'sr-only')}>{label}</span>
          </li>
        )
      })}
    </ul>
  )
}
