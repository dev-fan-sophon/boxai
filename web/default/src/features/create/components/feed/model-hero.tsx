import { Link } from '@tanstack/react-router'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'

import {
  AudioLines,
  ImageIcon,
  LayoutDashboard,
  Music2,
  Sparkles,
  Upload,
  Video,
  type IconComponent,
} from '@/components/icons'
import type { AudioKind } from '@/features/playground/lib/studio/model-modality'
import type { StudioModality } from '@/features/playground/types'
import type { PricingModel } from '@/features/pricing/types'
import { MOTION_SPRING, MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'
import { cn } from '@/lib/utils'

export type StudioLaunchTemplate = {
  id: string
  titleKey: string
  promptKey: string
  meta: string
  aspectRatio?: string
  audioTool?: AudioKind
  gradientClass: string
  Icon: IconComponent
}

type ModelHeroProps = {
  model?: PricingModel
  modelName: string
  /** When set to image/video/audio, show the Studio Launchpad for that tool. */
  modality?: Exclude<StudioModality, 'chat'>
  className?: string
  compact?: boolean
  /** Fills the composer with a starter prompt. */
  onPickExample?: (prompt: string) => void
  /** Applies a full template card (prompt + recommended preset). */
  onPickTemplate?: (template: {
    prompt: string
    aspectRatio?: string
    audioTool?: AudioKind
  }) => void
  /** Starter prompts (i18n keys) replacing the modality defaults. */
  exampleKeys?: string[]
}

const TEMPLATES_BY_MODALITY: Record<
  Exclude<StudioModality, 'chat'>,
  StudioLaunchTemplate[]
> = {
  image: [
    {
      id: 'hoian-film',
      titleKey: 'Golden hour street film',
      promptKey: 'A cozy café in Hoi An at golden hour, 35mm film photo',
      meta: '3:2 · Film',
      aspectRatio: '3:2',
      gradientClass: 'from-warning/30 via-chart-3/20 to-card',
      Icon: ImageIcon,
    },
    {
      id: 'coffee-packshot',
      titleKey: 'Studio product packshot',
      promptKey:
        'Ceramic coffee cup product shot, {studio light|window light|neon night}',
      meta: '1:1 · Batch {a|b}',
      aspectRatio: '1:1',
      gradientClass: 'from-primary/30 via-chart-1/20 to-card',
      Icon: Sparkles,
    },
    {
      id: 'halong-poster',
      titleKey: 'Editorial travel poster',
      promptKey: 'Minimal travel poster of Ha Long Bay, flat illustration',
      meta: '3:4 · Poster',
      aspectRatio: '3:4',
      gradientClass: 'from-chart-4/30 via-chart-2/20 to-card',
      Icon: ImageIcon,
    },
  ],
  video: [
    {
      id: 'sapa-drone',
      titleKey: 'Aerial landscape reveal',
      promptKey: 'Slow drone shot over Sa Pa rice terraces at sunrise',
      meta: '16:9 · Cinema',
      aspectRatio: '16:9',
      gradientClass: 'from-warning/30 via-chart-1/20 to-card',
      Icon: Video,
    },
    {
      id: 'saigon-street',
      titleKey: 'Saigon night handheld',
      promptKey:
        'Street food vendor in Saigon at night, handheld camera, {close-up|wide shot}',
      meta: '9:16 · Variants',
      aspectRatio: '9:16',
      gradientClass: 'from-primary/30 via-chart-3/20 to-card',
      Icon: Video,
    },
    {
      id: 'product-orbit',
      titleKey: 'Studio product orbit',
      promptKey:
        'Smooth 360 orbit around matte minimalist headphones on dark pedestal, rim light',
      meta: '16:9 · Studio',
      aspectRatio: '16:9',
      gradientClass: 'from-chart-5/30 via-chart-2/20 to-card',
      Icon: Sparkles,
    },
  ],
  audio: [
    {
      id: 'welcome-voiceover',
      titleKey: 'Crisp studio narration',
      promptKey: 'Hello! Welcome to BoxAI. How can I help you today?',
      meta: 'Speech',
      audioTool: 'speech',
      gradientClass: 'from-success/25 via-chart-5/20 to-card',
      Icon: AudioLines,
    },
    {
      id: 'saigon-rain',
      titleKey: 'Ambient rain foley',
      promptKey: 'Heavy rain on a tin roof at night, distant thunder',
      meta: 'Sound effects',
      audioTool: 'sfx',
      gradientClass: 'from-chart-4/25 via-chart-2/20 to-card',
      Icon: AudioLines,
    },
    {
      id: 'lofi-study',
      titleKey: 'Lo-fi piano backdrop',
      promptKey: 'Upbeat lo-fi beat with soft piano, 90 BPM, for studying',
      meta: 'Music',
      audioTool: 'music',
      gradientClass: 'from-primary/25 via-chart-1/20 to-card',
      Icon: Music2,
    },
  ],
}

const MODALITY_HEADING: Record<
  Exclude<StudioModality, 'chat'>,
  { titleKey: string; descriptionKey: string; Icon: IconComponent }
> = {
  image: {
    titleKey: 'Image Studio',
    descriptionKey:
      'Generate, iterate and remix visuals across frontier image models.',
    Icon: ImageIcon,
  },
  video: {
    titleKey: 'Video Studio',
    descriptionKey:
      'Direct clips from text, keyframes, reference assets or multi-shot storyboards.',
    Icon: Video,
  },
  audio: {
    titleKey: 'Audio Studio',
    descriptionKey:
      'Craft speech, multi-speaker dialogue, sound effects, music and transcripts.',
    Icon: Music2,
  },
}

export function ModelHero(props: ModelHeroProps) {
  const { t } = useTranslation()
  const modality = props.modality
  const heading = modality ? MODALITY_HEADING[modality] : null
  const HeadingIcon = heading?.Icon
  const templates = modality ? TEMPLATES_BY_MODALITY[modality] : []

  if (props.compact) {
    return (
      <div
        className={cn(
          'mx-auto flex w-full max-w-md flex-col items-center gap-3 py-6 text-center',
          props.className
        )}
      >
        {HeadingIcon && (
          <span className='bg-muted/60 ring-border/70 flex size-14 items-center justify-center rounded-2xl ring-1'>
            <HeadingIcon
              className='text-foreground/80 size-7'
              aria-hidden='true'
            />
          </span>
        )}
      </div>
    )
  }

  return (
    <motion.div
      initial={MOTION_VARIANTS.slideUp.initial}
      animate={MOTION_VARIANTS.slideUp.animate}
      transition={MOTION_TRANSITION.default}
      className={cn(
        'mx-auto flex w-full max-w-4xl flex-col items-center px-3 pt-8 pb-6 text-center sm:px-6 md:pt-12',
        props.className
      )}
    >
      <div className='space-y-2'>
        <div className='bg-primary/10 text-primary ring-primary/20 text-2xs mx-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ring-1'>
          {HeadingIcon ? (
            <HeadingIcon className='size-3.5' aria-hidden='true' />
          ) : (
            <Sparkles className='size-3.5' aria-hidden='true' />
          )}
          <span>{heading ? t(heading.titleKey) : props.modelName}</span>
        </div>
        <h2 className='text-foreground text-xl font-semibold tracking-tight sm:text-2xl'>
          {heading
            ? t(heading.titleKey)
            : props.modelName || t('Select a model')}
        </h2>
        <p className='text-muted-foreground mx-auto max-w-xl text-sm leading-relaxed text-pretty'>
          {heading
            ? t(heading.descriptionKey)
            : props.model?.description ||
              t('Select a model from the catalog to start creating.')}
        </p>
      </div>

      {props.exampleKeys &&
      props.exampleKeys.length > 0 &&
      props.onPickExample ? (
        <div className='mt-6 flex max-w-2xl flex-wrap justify-center gap-2'>
          {props.exampleKeys.map((key) => (
            <button
              key={key}
              type='button'
              onClick={() => props.onPickExample?.(t(key))}
              className='border-border/70 bg-card/70 text-foreground/90 hover:border-primary/50 hover:bg-card focus-visible:ring-ring transition-ui duration-control rounded-xl border px-3.5 py-2 text-left text-xs text-pretty shadow-xs outline-none focus-visible:ring-2'
            >
              {t(key)}
            </button>
          ))}
        </div>
      ) : (
        templates.length > 0 &&
        (props.onPickTemplate || props.onPickExample) && (
          <div className='mt-7 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-3'>
            {templates.map((item) => {
              const Icon = item.Icon
              const promptText = t(item.promptKey)
              return (
                <motion.button
                  key={item.id}
                  type='button'
                  whileHover={{ y: -2 }}
                  transition={MOTION_SPRING.snappy}
                  onClick={() => {
                    if (props.onPickTemplate) {
                      props.onPickTemplate({
                        prompt: promptText,
                        aspectRatio: item.aspectRatio,
                        audioTool: item.audioTool,
                      })
                    } else {
                      props.onPickExample?.(promptText)
                    }
                  }}
                  className='group border-border/60 bg-card/75 hover:border-primary/45 hover:bg-card focus-visible:ring-ring transition-ui duration-control relative flex flex-col overflow-hidden rounded-2xl border p-3.5 text-left shadow-xs outline-none focus-visible:ring-2'
                >
                  <div
                    className={cn(
                      'mb-3 flex h-14 items-center justify-between rounded-xl bg-gradient-to-br px-3 ring-1 ring-inset ring-foreground/5',
                      item.gradientClass
                    )}
                  >
                    <span className='bg-background/70 text-foreground flex size-8 items-center justify-center rounded-lg backdrop-blur-sm'>
                      <Icon className='size-4' aria-hidden='true' />
                    </span>
                    <span className='bg-background/70 text-foreground/85 text-3xs rounded-full px-2 py-0.5 font-mono font-medium backdrop-blur-sm'>
                      {item.meta}
                    </span>
                  </div>
                  <span className='text-foreground text-xs font-semibold'>
                    {t(item.titleKey)}
                  </span>
                  <span className='text-muted-foreground text-2xs mt-1 line-clamp-2 leading-relaxed text-pretty'>
                    {promptText}
                  </span>
                </motion.button>
              )
            })}
          </div>
        )
      )}

      <div className='text-2xs mt-6 flex flex-wrap items-center justify-center gap-2'>
        {(modality === 'image' || modality === 'video') && (
          <span className='border-border/60 bg-muted/40 text-muted-foreground inline-flex items-center gap-1.5 rounded-full border border-dashed px-3 py-1'>
            <Upload className='size-3.5' aria-hidden='true' />
            {t('Drop media anywhere to attach as reference')}
          </span>
        )}
        {(modality === 'image' || modality === 'video') && (
          <Link
            to='/studio/canvas'
            className='border-border/70 bg-card/80 text-muted-foreground hover:border-border hover:text-foreground transition-ui inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium'
          >
            <LayoutDashboard className='size-3.5' aria-hidden='true' />
            <span>{t('Open Node Canvas')}</span>
          </Link>
        )}
      </div>
    </motion.div>
  )
}
