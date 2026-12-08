import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Camera,
  ChevronDown,
  Clock,
  Layers,
  Monitor,
  Volume2,
  VolumeX,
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
  getVideoCapabilityMode,
  useVideoCapabilities,
} from '@/features/playground/hooks/use-video-capabilities'
import { BATCH_COUNTS } from '@/features/playground/lib/studio/batch-plan'
import {
  applyResolvedVideoSettings,
  resolveVideoOptions,
  VIDEO_CAMERA_CONTROLS,
  videoDurationOptions,
  videoResolutionsForRatio,
  withReferenceVideoRatio,
  type VideoAspectRatio,
} from '@/features/playground/lib/studio/video-capabilities'
import type { StudioSettings } from '@/features/playground/types'
import { cn } from '@/lib/utils'
import { usePlaygroundStore } from '@/stores/playground-store'

import {
  VideoCameraGrid,
  VisualAspectRatioGrid,
} from '../settings/visual-controls'

/** Inline video parameters, resolved from the model capability profile. */
export function VideoParamChips(props: {
  hasImage: boolean
  /** Seedance 2.5 pins the ratio once a reference video is attached. */
  hasReferenceVideo?: boolean
}) {
  const { t } = useTranslation()
  const [ratioOpen, setRatioOpen] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const model = usePlaygroundStore((state) => state.config.model)
  const group = usePlaygroundStore((state) => state.config.group)
  const settings = usePlaygroundStore((state) => state.studioSettings)
  const setStudioSettings = usePlaygroundStore(
    (state) => state.setStudioSettings
  )
  const query = useVideoCapabilities(group, model, true)
  const mode = getVideoCapabilityMode(
    props.hasImage,
    settings.videoReferenceMode,
    query.data
  )
  const capabilities = withReferenceVideoRatio(
    query.data?.[mode],
    props.hasReferenceVideo === true
  )
  if (!capabilities) return null
  const options = resolveVideoOptions(
    capabilities,
    {
      aspectRatio: settings.videoAspectRatio,
      resolution: settings.videoResolution,
      seconds: settings.videoDuration,
      size: settings.videoSize,
      generateAudio: settings.videoGenerateAudio,
      referenceMode: settings.videoReferenceMode,
      count: settings.videoCount,
    },
    { hasImage: props.hasImage, mode }
  )

  const persist = (patch: Partial<StudioSettings>) =>
    setStudioSettings((prev) =>
      applyResolvedVideoSettings(prev, capabilities, patch, {
        hasImage: props.hasImage,
        mode,
      })
    )

  const ratioLabel = (ratio: VideoAspectRatio) =>
    ratio === 'adaptive' ? t('Auto') : ratio
  // A pinned ratio follows the attached reference video, not a frame image.
  const adaptiveLabel = t(
    props.hasReferenceVideo ? 'Auto (match video)' : 'Auto (match image)'
  )
  const activeCameraControl = VIDEO_CAMERA_CONTROLS.find(
    (item) => item.value === settings.videoCameraControl
  )

  return (
    <>
      <Popover open={ratioOpen} onOpenChange={setRatioOpen}>
        <PopoverTrigger
          aria-label={t('Aspect ratio')}
          title={t('Aspect ratio')}
          className={cn(
            'border-border/80 bg-background/70 text-foreground/85 inline-flex h-8 shrink-0 touch-manipulation items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
            'hover:border-border hover:text-foreground focus-visible:ring-ring transition-colors outline-none focus-visible:ring-2',
            ratioOpen && 'border-primary/50 text-foreground'
          )}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <AspectGlyph size={options.aspectRatio} />
          <span className='max-w-24 truncate tabular-nums'>
            {ratioLabel(options.aspectRatio)}
          </span>
          <ChevronDown
            className={cn(
              'text-muted-foreground size-3 transition-transform',
              ratioOpen && 'rotate-180'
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
            {t('Aspect ratio')}
          </p>
          <VisualAspectRatioGrid
            ariaLabel={t('Aspect ratio')}
            columns={capabilities.aspectRatios.length <= 3 ? 3 : 4}
            value={options.aspectRatio}
            onChange={(aspectRatio) => {
              persist({ videoAspectRatio: aspectRatio })
              setRatioOpen(false)
            }}
            options={capabilities.aspectRatios.map((ratio) => ({
              value: ratio,
              label: ratioLabel(ratio),
              hint: ratio === 'adaptive' ? adaptiveLabel : ratioLabel(ratio),
              glyphSize: ratio,
            }))}
          />
        </PopoverContent>
      </Popover>

      <ParamChip
        icon={<Monitor />}
        ariaLabel={t('Resolution')}
        valueLabel={options.resolution}
        value={options.resolution}
        onChange={(resolution) => persist({ videoResolution: resolution })}
        options={videoResolutionsForRatio(
          capabilities,
          options.aspectRatio
        ).map((resolution) => {
          const needsImage =
            capabilities.imageOnlyResolutions.includes(resolution) &&
            !props.hasImage
          return {
            value: resolution,
            label: resolution,
            disabled: needsImage,
            hint: needsImage ? t('Needs a reference image') : undefined,
          }
        })}
      />
      <ParamChip
        icon={<Clock />}
        ariaLabel={t('Duration (seconds)')}
        valueLabel={`${options.duration}s`}
        value={String(options.duration)}
        onChange={(seconds) => persist({ videoDuration: Number(seconds) })}
        options={videoDurationOptions(capabilities).map((duration) => ({
          value: String(duration),
          label: t('{{count}}s', { count: duration }),
        }))}
      />
      {capabilities.supportsCameraControl ? (
        <Popover open={cameraOpen} onOpenChange={setCameraOpen}>
          <PopoverTrigger
            aria-label={t('Camera control')}
            title={t('Camera control')}
            className={cn(
              'border-border/80 bg-background/70 text-foreground/85 inline-flex h-8 shrink-0 touch-manipulation items-center gap-1 rounded-full border px-2.5 text-xs font-medium',
              'hover:border-border hover:text-foreground focus-visible:ring-ring transition-colors outline-none focus-visible:ring-2',
              (cameraOpen || Boolean(settings.videoCameraControl)) &&
                'border-primary/50 text-foreground'
            )}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Camera className='text-muted-foreground size-3.5' />
            <span className='max-w-24 truncate'>
              {activeCameraControl
                ? t(activeCameraControl.labelKey)
                : t('Auto')}
            </span>
            <ChevronDown
              className={cn(
                'text-muted-foreground size-3 transition-transform',
                cameraOpen && 'rotate-180'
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
              {t('Camera control')}
            </p>
            <VideoCameraGrid
              value={settings.videoCameraControl ?? ''}
              onChange={(videoCameraControl) => {
                persist({ videoCameraControl })
                setCameraOpen(false)
              }}
            />
          </PopoverContent>
        </Popover>
      ) : null}
      {capabilities.supportsAudioToggle ? (
        <TogglePill
          icon={options.generateAudio ? <Volume2 /> : <VolumeX />}
          label={options.generateAudio ? t('Audio') : t('Muted')}
          title={t('Generate audio with the video')}
          active={options.generateAudio}
          onToggle={() =>
            persist({ videoGenerateAudio: !options.generateAudio })
          }
        />
      ) : null}
      <ParamChip
        icon={<Layers />}
        ariaLabel={t('Videos per prompt')}
        valueLabel={`×${options.count}`}
        value={String(options.count)}
        onChange={(count) => persist({ videoCount: Number(count) })}
        options={BATCH_COUNTS.map((count) => ({
          value: String(count),
          label: t('{{count}} videos', { count }),
        }))}
      />
    </>
  )
}
