import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import { useTranslation } from 'react-i18next'

import {
  ImageIcon,
  LayoutDashboard,
  Music2,
  Sparkles,
  Video,
  type IconComponent,
} from '@/components/icons'
import type { StudioModality } from '@/features/playground/types'
import type { PricingModel } from '@/features/pricing/types'
import { MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'
import { cn } from '@/lib/utils'

type ModelHeroProps = {
  model?: PricingModel
  modelName: string
  /** When set to image/video/audio, show a generic tool title instead of the model id. */
  modality?: Exclude<StudioModality, 'chat'>
  className?: string
  compact?: boolean
  /** Fills the composer with a starter prompt. */
  onPickExample?: (prompt: string) => void
  /** Starter prompts (i18n keys) replacing the modality defaults. */
  exampleKeys?: string[]
}

const MEDIA_HERO: Record<
  Exclude<StudioModality, 'chat'>,
  {
    titleKey: string
    descriptionKey: string
    tipKeys: string[]
    /** Starter prompts; one shows off `{a|b}` variants for batch runs. */
    exampleKeys: string[]
    Icon: IconComponent
    accent: string
  }
> = {
  image: {
    titleKey: 'Image generation',
    descriptionKey: 'Describe a scene and generate images.',
    tipKeys: [
      'Tip: mention style, lighting, and camera angle',
      'Tip: add a reference image to guide the look',
    ],
    exampleKeys: [
      'A cozy café in Hoi An at golden hour, 35mm film photo',
      'Ceramic coffee cup product shot, {studio light|window light|neon night}',
      'Minimal travel poster of Ha Long Bay, flat illustration',
    ],
    Icon: ImageIcon,
    accent: 'from-chart-3/25 via-chart-4/15 to-transparent',
  },
  video: {
    titleKey: 'Video generation',
    descriptionKey: 'Describe a scene and generate videos.',
    tipKeys: [
      'Tip: describe motion, duration, and camera path',
      'Tip: use a first frame to lock the composition',
    ],
    exampleKeys: [
      'Slow drone shot over Sa Pa rice terraces at sunrise',
      'Street food vendor in Saigon at night, handheld camera, {close-up|wide shot}',
    ],
    Icon: Video,
    accent: 'from-warning/25 via-chart-1/15 to-transparent',
  },
  audio: {
    titleKey: 'Audio generation',
    descriptionKey:
      'Create speech, sound effects and music, or transcribe, re-voice and clean up recordings.',
    tipKeys: [
      'Tip: pick a tool — Speech, Sound effects, Music, Transcribe, Voice changer or Isolate',
      'Tip: adjust voice and speed in settings',
    ],
    exampleKeys: ['Hello! Welcome to BoxAI. How can I help you today?'],
    Icon: Music2,
    accent: 'from-success/25 via-chart-5/15 to-transparent',
  },
}

export function ModelHero(props: ModelHeroProps) {
  const { t } = useTranslation()
  // Kept for the decorative CSS halo below, which is a keyframe class rather
  // than a motion value and so is invisible to `MotionConfig`.
  const shouldReduce = useReducedMotion()
  const media = props.modality ? MEDIA_HERO[props.modality] : null
  const title = media
    ? t(media.titleKey)
    : props.modelName || t('Select a model')
  let description = t('Select a model from the catalog to start creating.')
  if (media) {
    description = t(media.descriptionKey)
  } else if (props.model?.description) {
    description = props.model.description
  } else if (props.model?.vendor_description) {
    description = props.model.vendor_description
  } else if (props.model?.usage_notes) {
    description = props.model.usage_notes
  }
  const Icon = media?.Icon
  const tip = media ? t(media.tipKeys[0]) : null

  const content = (
    <div
      className={cn(
        'mx-auto flex w-full max-w-2xl flex-col items-center px-3 text-center sm:px-4',
        props.compact ? 'gap-3 py-4' : 'gap-4 py-7 sm:gap-5 sm:py-10 md:py-14',
        props.className
      )}
    >
      <div className='relative'>
        {media && !shouldReduce && (
          <div
            className={cn(
              'pointer-events-none absolute -inset-5 rounded-full bg-gradient-to-br blur-2xl sm:-inset-6',
              media.accent,
              'generation-glow-pulse'
            )}
            aria-hidden='true'
          />
        )}
        <div
          className={cn(
            'relative flex items-center justify-center rounded-full',
            'bg-muted/50 ring-border/80 shadow-sm ring-1',
            props.compact ? 'size-16' : 'size-20 sm:size-24 md:size-28'
          )}
        >
          {Icon ? (
            <Icon
              className={cn(
                'text-foreground/80',
                props.compact ? 'size-9' : 'size-10 sm:size-12 md:size-14'
              )}
              aria-hidden='true'
            />
          ) : null}
        </div>
      </div>

      {!props.compact && (
        <div className='space-y-1.5 sm:space-y-2'>
          <p className='text-foreground text-base font-semibold tracking-tight sm:text-lg md:text-xl'>
            {title}
          </p>
          <p className='text-muted-foreground mx-auto max-w-md text-sm leading-relaxed text-pretty'>
            {description}
          </p>
        </div>
      )}

      {media && tip && !props.compact && (
        <div className='border-border/70 bg-muted/40 text-muted-foreground ring-foreground/5 flex max-w-md items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-xs leading-relaxed ring-1 ring-inset'>
          <Sparkles
            className='text-primary mt-0.5 size-3.5 shrink-0'
            aria-hidden='true'
          />
          <span className='text-pretty'>{tip}</span>
        </div>
      )}

      {media && props.onPickExample && !props.compact && (
        <div className='flex max-w-xl flex-wrap justify-center gap-2'>
          {(props.exampleKeys ?? media.exampleKeys).map((key) => (
            <button
              key={key}
              type='button'
              className='border-border/80 bg-background text-foreground/85 hover:border-primary/40 hover:text-foreground focus-visible:ring-ring transition-ui duration-control rounded-full border px-3 py-1.5 text-left text-xs text-pretty outline-none focus-visible:ring-2'
              onClick={() => props.onPickExample?.(t(key))}
            >
              {t(key)}
            </button>
          ))}
        </div>
      )}

      {(props.modality === 'image' || props.modality === 'video') &&
        !props.compact && (
          <Link
            to='/studio/canvas'
            className='border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:text-foreground transition-ui inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium'
          >
            <LayoutDashboard className='size-3.5' aria-hidden='true' />
            <span>{t('Open Node Canvas')}</span>
          </Link>
        )}

      {!media && (
        <div className='border-border bg-muted/60 ring-foreground/5 max-h-40 overflow-y-auto rounded-2xl border px-4 py-3 text-left ring-1 ring-inset'>
          <p className='text-muted-foreground text-sm leading-relaxed text-pretty'>
            {description}
          </p>
        </div>
      )}
    </div>
  )

  return (
    <motion.div
      initial={MOTION_VARIANTS.slideUp.initial}
      animate={MOTION_VARIANTS.slideUp.animate}
      transition={MOTION_TRANSITION.default}
    >
      {content}
    </motion.div>
  )
}
