import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { FundingErrorNotice } from '@/components/funding-error-notice'
import {
  AlertCircle,
  Check,
  Clock,
  Download,
  Heart,
  ImageIcon,
  ImagePlus,
  Info,
  Loader2,
  Music2,
  RefreshCcw,
  Sparkles,
  StepForward,
  Video,
  Wand2,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useVideoTaskResult } from '@/features/playground/hooks/use-video-task-result'
import {
  downloadGeneratedMedia,
  retryGeneratedImage,
} from '@/features/playground/lib/download-generated-media'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import type { PendingStudioRun } from '@/features/playground/lib/studio/studio-feed'
import {
  formatTaskCharge,
  type TaskCharge,
} from '@/features/usage-logs/lib/task-charge'
import { getFundingError } from '@/lib/funding-error'
import { cn } from '@/lib/utils'

import { estimateGenerationMs } from '../../lib/generation-eta'
import { parseTranscript } from '../../lib/transcript'
import { resolveVideoLastFrame } from '../../lib/video-last-frame'
import { AudioPlayer } from './audio-player'
import { TranscriptCard } from './transcript-card'

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (min <= 0) return `${sec}s`
  return `${min}:${String(sec).padStart(2, '0')}`
}

function useElapsedMs(startedAt?: number): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (startedAt == null) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [startedAt])
  return startedAt == null ? undefined : Math.max(0, now - startedAt)
}

const MODALITY_ICON = { image: ImageIcon, video: Video, audio: Music2 }

const TILE_FRAME =
  'relative w-full overflow-hidden rounded-xl ring-1 ring-border/50 generation-slot-enter'

/**
 * Placeholder for one job of a batch: queued (cancellable), running (live
 * timer), or failed (retry / dismiss). Occupies the same box its result will,
 * so a streaming batch does not reflow as tiles resolve.
 */
export function PendingTile(props: {
  job: PendingStudioRun
  ratio: number
  showPrompt: boolean
  onRetry: () => void
  onCancel: () => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const { job } = props
  const elapsedMs = useElapsedMs(
    job.status === 'running' ? job.startedAt : undefined
  )
  const elapsed = elapsedMs == null ? '' : formatElapsed(elapsedMs)
  // Learned from this browser's recent runs of the same model.
  const [estimateMs] = useState(() => estimateGenerationMs(job.input.model))
  let progressHint = ''
  if (elapsedMs != null && estimateMs) {
    const remaining = Math.ceil((estimateMs - elapsedMs) / 1000)
    if (elapsedMs > estimateMs * 1.5) {
      progressHint = t('Taking longer than usual')
    } else if (remaining > 0) {
      progressHint = t('~{{seconds}}s left', { seconds: remaining })
    } else {
      progressHint = t('Almost done…')
    }
  }
  const queueLabel = job.queuePosition
    ? t('#{{position}} in queue', { position: job.queuePosition })
    : t('Queued')
  const Icon = MODALITY_ICON[job.input.modality]

  if (job.status === 'error' && getFundingError(job.errorCode)) {
    return (
      <FundingErrorNotice code={job.errorCode} className='self-start'>
        <Button size='sm' variant='outline' onClick={props.onRetry}>
          {t('Retry')}
        </Button>
        <Button size='sm' variant='ghost' onClick={props.onDismiss}>
          {t('Dismiss')}
        </Button>
      </FundingErrorNotice>
    )
  }

  if (job.status === 'error' && job.unsaved) {
    const { unsaved } = job
    return (
      <div
        className={cn(
          TILE_FRAME,
          'bg-warning-subtle ring-warning/40 flex flex-col gap-2 p-3'
        )}
        style={{ aspectRatio: props.ratio }}
        role='alert'
      >
        {unsaved.kind === 'image' ? (
          <img
            src={unsaved.previewUrl}
            alt={job.input.prompt}
            className='min-h-0 flex-1 rounded-md object-contain'
          />
        ) : (
          <audio
            src={unsaved.previewUrl}
            controls
            className='w-full'
            aria-label={job.input.prompt}
          />
        )}
        <p className='text-warning-subtle-foreground text-xs text-pretty'>
          {t(
            'Generated, but saving to your library failed. Save it before leaving this page.'
          )}
        </p>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Button size='xs' variant='outline' onClick={props.onRetry}>
            <RefreshCcw className='size-3' />
            {t('Retry saving')}
          </Button>
          <Button
            size='xs'
            variant='ghost'
            onClick={() =>
              void downloadGeneratedMedia(
                unsaved.previewUrl,
                `studio-${job.clientId}`,
                unsaved.kind
              )
            }
          >
            {t('Download')}
          </Button>
          <Button
            size='xs'
            variant='ghost'
            className='text-muted-foreground'
            onClick={props.onDismiss}
          >
            {t('Discard')}
          </Button>
        </div>
      </div>
    )
  }

  if (job.status === 'error') {
    return (
      <div
        className={cn(
          TILE_FRAME,
          'ring-destructive/40 bg-destructive/8 flex flex-col gap-2 p-3'
        )}
        style={{ aspectRatio: props.ratio }}
        role='alert'
      >
        <div className='flex min-h-0 flex-1 items-start gap-1.5'>
          <AlertCircle className='text-destructive mt-0.5 size-3.5 shrink-0' />
          <p
            className='text-destructive line-clamp-4 text-xs text-pretty'
            title={job.error}
          >
            {job.error || t('Generation failed.')}
          </p>
        </div>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Button size='xs' variant='outline' onClick={props.onRetry}>
            <RefreshCcw className='size-3' />
            {t('Retry')}
          </Button>
          <Button
            size='xs'
            variant='ghost'
            className='text-muted-foreground'
            onClick={props.onDismiss}
          >
            {t('Dismiss')}
          </Button>
        </div>
      </div>
    )
  }

  const queued = job.status === 'queued'
  return (
    <div
      className={cn(
        TILE_FRAME,
        queued ? 'bg-muted/20 ring-dashed' : 'bg-card/60'
      )}
      style={{ aspectRatio: props.ratio }}
      role='status'
      aria-label={
        queued ? queueLabel : t('Generating… {{elapsed}}', { elapsed })
      }
    >
      {!queued && <div className='skeleton-shimmer absolute inset-0' />}
      {!queued && (
        <div
          className='generation-scanline pointer-events-none absolute inset-x-0 h-1/3 opacity-70'
          aria-hidden='true'
        />
      )}
      <div className='absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-2 text-center'>
        <span
          className={cn(
            'bg-background/60 text-muted-foreground ring-border/50 flex size-9 items-center justify-center rounded-full ring-1 backdrop-blur-md',
            !queued && 'generation-orb-pulse'
          )}
          aria-hidden='true'
        >
          {queued ? (
            <Clock className='size-4 opacity-70' />
          ) : (
            <Icon className='size-4 opacity-75' />
          )}
        </span>
        <span className='text-muted-foreground text-2xs font-medium tabular-nums'>
          {queued ? queueLabel : elapsed}
        </span>
        {!queued && progressHint && (
          <span className='text-muted-foreground/80 text-3xs tabular-nums'>
            {progressHint}
          </span>
        )}
      </div>
      {queued && (
        <button
          type='button'
          className='bg-background/80 text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute top-2 right-2 flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2'
          aria-label={t('Cancel')}
          title={t('Cancel')}
          onClick={props.onCancel}
        >
          <X className='size-3.5' />
        </button>
      )}
      {props.showPrompt && (
        <p className='text-muted-foreground text-2xs absolute inset-x-2 bottom-2 line-clamp-1 text-center'>
          {job.input.prompt}
        </p>
      )}
      {!queued && (
        <div className='bg-background/40 absolute inset-x-0 bottom-0 h-0.5 overflow-hidden'>
          <div className='from-primary/10 via-primary to-primary/10 generation-indeterminate absolute inset-y-0 w-1/3 bg-gradient-to-r' />
        </div>
      )}
    </div>
  )
}

function TileActionIcon(props: { downloading: boolean; done: boolean }) {
  if (props.downloading) return <Loader2 className='size-3.5 animate-spin' />
  if (props.done) return <Check className='text-success size-3.5' />
  return <Download className='size-3.5' />
}

/**
 * Finished image in the gallery grid: edge-to-edge framing with subtle glass
 * metadata & action overlays on hover, favorite indicator, and lightbox zoom.
 */
export function ImageResultTile(props: {
  url: string
  alt: string
  caption?: string
  ratio: number
  index: number
  downloading: boolean
  /** In select mode a click toggles selection instead of opening. */
  selectMode?: boolean
  selected?: boolean
  /** `range` is true for a shift-click (extend from the last clicked tile). */
  onSelect?: (range: boolean) => void
  onOpen: () => void
  onDownload: () => void
  onUseAsReference?: () => void
  onVary?: () => void
  favorite?: boolean
  onToggleFavorite?: () => void
  onInspect?: () => void
}) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [justDownloaded, setJustDownloaded] = useState(false)

  useEffect(() => {
    if (!justDownloaded) return
    const id = window.setTimeout(() => setJustDownloaded(false), 1600)
    return () => window.clearTimeout(id)
  }, [justDownloaded])

  return (
    <figure
      className={cn(
        TILE_FRAME,
        'bg-card/50 group generation-result-enter hover:ring-border hover:shadow-raised transition-ui duration-control',
        props.selected &&
          'ring-primary ring-offset-background hover:ring-primary ring-2 ring-offset-2'
      )}
      style={{
        aspectRatio: natural ? natural.w / natural.h : props.ratio,
        animationDelay: `${Math.min(props.index, 8) * 40}ms`,
      }}
    >
      {!loaded && <div className='skeleton-shimmer absolute inset-0' />}
      <img
        src={props.url}
        alt={props.alt}
        className={cn(
          'duration-page absolute inset-0 size-full object-contain transition-transform group-hover:scale-[1.015]',
          loaded ? 'generation-image-reveal opacity-100' : 'opacity-0'
        )}
        referrerPolicy='no-referrer'
        loading='lazy'
        decoding='async'
        onError={(event) => retryGeneratedImage(event.currentTarget)}
        onLoad={(event) => {
          const image = event.currentTarget
          if (image.naturalWidth > 0 && image.naturalHeight > 0) {
            setNatural({ w: image.naturalWidth, h: image.naturalHeight })
          }
          setLoaded(true)
        }}
      />
      {props.selectMode ? (
        <button
          type='button'
          role='checkbox'
          aria-checked={Boolean(props.selected)}
          aria-label={t('Select image')}
          className='focus-visible:ring-ring absolute inset-0 z-[5] cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset'
          onMouseDown={(event) => {
            if (event.shiftKey) event.preventDefault()
          }}
          onClick={(event) => props.onSelect?.(event.shiftKey)}
        />
      ) : (
        <button
          type='button'
          className='focus-visible:ring-ring absolute inset-0 z-[5] cursor-zoom-in rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset'
          aria-label={t('View full image')}
          onClick={(event) => {
            const modified = event.shiftKey || event.metaKey || event.ctrlKey
            if (modified && props.onSelect) {
              props.onSelect(event.shiftKey)
              return
            }
            props.onOpen()
          }}
        />
      )}
      {props.selectMode && (
        <span
          aria-hidden='true'
          className={cn(
            'pointer-events-none absolute top-2 left-2 z-10 flex size-5 items-center justify-center rounded-full border shadow-sm',
            'transition-ui duration-control',
            props.selected
              ? 'bg-primary border-primary text-primary-foreground'
              : 'bg-background/80 border-border backdrop-blur-sm'
          )}
        >
          {props.selected && <Check className='size-3' strokeWidth={3} />}
        </span>
      )}
      {props.selected && (
        <span
          aria-hidden='true'
          className='bg-primary/10 pointer-events-none absolute inset-0'
        />
      )}
      {natural && !props.selectMode && (
        <span className='bg-background/80 text-foreground/90 text-3xs pointer-events-none absolute top-2 left-2 z-10 rounded-full px-1.5 py-0.5 font-mono opacity-0 shadow-xs backdrop-blur-md transition-opacity group-hover:opacity-100'>
          {natural.w}×{natural.h}
        </span>
      )}
      {props.onToggleFavorite && !props.selectMode && (
        <Button
          type='button'
          size='icon-sm'
          variant='secondary'
          className={cn(
            'bg-background/80 text-foreground hover:bg-background pointer-events-auto absolute top-2 right-2 z-10 size-7 rounded-full shadow-xs backdrop-blur-md transition-opacity',
            props.favorite
              ? 'opacity-100'
              : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
          )}
          aria-label={props.favorite ? t('Remove favorite') : t('Favorite')}
          title={props.favorite ? t('Remove favorite') : t('Favorite')}
          onClick={props.onToggleFavorite}
        >
          <Heart
            weight={props.favorite ? 'fill' : 'regular'}
            className={cn('size-3.5', props.favorite && 'text-destructive')}
          />
        </Button>
      )}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1.5 p-2',
          'bg-gradient-to-t from-black/70 via-black/30 to-transparent',
          'opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100',
          props.selectMode && 'hidden'
        )}
      >
        {props.caption && (
          <figcaption className='text-2xs line-clamp-2 px-1 text-white/90'>
            {props.caption}
          </figcaption>
        )}
        <div className='flex items-center justify-end gap-1'>
          {props.onInspect && (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Inspect recipe')}
              title={t('Inspect recipe')}
              onClick={props.onInspect}
            >
              <Info className='size-3.5' />
            </Button>
          )}
          {props.onVary && (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Vary')}
              title={t('Vary: new batch from this image')}
              onClick={props.onVary}
            >
              <Sparkles className='size-3.5' />
            </Button>
          )}
          {props.onUseAsReference && (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Use as reference')}
              title={t('Use as reference')}
              onClick={props.onUseAsReference}
            >
              <ImagePlus className='size-3.5' />
            </Button>
          )}
          <Button
            type='button'
            size='icon-sm'
            variant='secondary'
            className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
            aria-label={t('Download')}
            title={t('Download')}
            disabled={props.downloading}
            onClick={() => {
              props.onDownload()
              setJustDownloaded(true)
            }}
          >
            <TileActionIcon
              downloading={props.downloading}
              done={justDownloaded && !props.downloading}
            />
          </Button>
        </div>
      </div>
    </figure>
  )
}

/** Playable URL for a video run: stored result or confirmed successful task. */
function useVideoRunSource(run: StudioRunSummary) {
  const shouldPoll = !run.resultUrl && Boolean(run.taskId)
  const task = useVideoTaskResult(run.taskId, shouldPoll)
  const src = run.resultUrl || task.resultUrl
  return {
    src,
    ready: Boolean(run.resultUrl) || task.ready,
    failed: task.failed,
    failReason: task.failReason,
    percent: task.percent,
  }
}

export function VideoResultTile(props: {
  run: StudioRunSummary
  ratio: number
  caption?: string
  /** Pre-charge while rendering, final charge and refund once settled. */
  charge?: TaskCharge
  downloading: boolean
  onDownload: (src: string) => void
  /** Starts a new draft whose first frame is this video's last frame. */
  onContinueFromFrame?: (frameUrl: string) => void
  onRemix?: (taskId: string, prompt: string) => void
  onToggleFavorite?: () => void
  onInspect?: () => void
}) {
  const { t } = useTranslation()
  const shouldReduceMotion = useReducedMotion()
  const videoRef = useRef<HTMLVideoElement>(null)
  const video = useVideoRunSource(props.run)
  const chargeLabel = props.charge ? formatTaskCharge(props.charge, t) : ''
  const [natural, setNatural] = useState<number | null>(null)
  const [readingFrame, setReadingFrame] = useState(false)
  const [hoverPlaying, setHoverPlaying] = useState(false)

  const continueFromFrame = async () => {
    const onContinue = props.onContinueFromFrame
    if (!onContinue || readingFrame) return
    setReadingFrame(true)
    try {
      onContinue(
        await resolveVideoLastFrame({
          taskId: props.run.taskId,
          videoSrc: video.src,
        })
      )
    } catch {
      toast.error(t('Could not read the last frame of this video.'))
    } finally {
      setReadingFrame(false)
    }
  }

  if (video.failed) {
    return (
      <div
        className={cn(
          TILE_FRAME,
          'ring-destructive/40 bg-destructive/8 flex items-start gap-2 p-3'
        )}
        style={{ aspectRatio: props.ratio }}
        role='alert'
      >
        <AlertCircle className='text-destructive mt-0.5 size-4 shrink-0' />
        <div className='min-w-0 space-y-1'>
          <p className='text-destructive line-clamp-4 text-xs text-pretty'>
            {video.failReason || t('Video generation failed.')}
          </p>
          {chargeLabel && (
            <p className='text-muted-foreground text-2xs tabular-nums'>
              {chargeLabel}
            </p>
          )}
        </div>
      </div>
    )
  }

  if (!video.ready || !video.src) {
    const percent =
      typeof video.percent === 'number' && video.percent > 0
        ? Math.min(100, video.percent)
        : null
    return (
      <div
        className={cn(TILE_FRAME, 'bg-card/60')}
        style={{ aspectRatio: props.ratio }}
        role='status'
        aria-label={t('Rendering video…')}
      >
        <div className='skeleton-shimmer absolute inset-0' />
        <div className='absolute inset-0 flex flex-col items-center justify-center gap-1.5'>
          <Video className='text-muted-foreground size-5' aria-hidden='true' />
          <span className='text-muted-foreground text-2xs font-medium tabular-nums'>
            {percent == null
              ? t('Rendering video…')
              : `${Math.round(percent)}%`}
          </span>
          {chargeLabel && (
            <span className='text-muted-foreground text-2xs tabular-nums'>
              {chargeLabel}
            </span>
          )}
        </div>
        <div className='bg-background/40 absolute inset-x-0 bottom-0 h-0.5 overflow-hidden'>
          {percent == null ? (
            <div className='from-primary/10 via-primary to-primary/10 generation-indeterminate absolute inset-y-0 w-1/3 bg-gradient-to-r' />
          ) : (
            <div
              className='bg-primary duration-expressive absolute inset-0 origin-left transition-transform'
              style={{ transform: `scaleX(${percent / 100})` }}
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <figure className='group flex flex-col gap-1.5'>
      <div
        className={cn(TILE_FRAME, 'bg-black')}
        style={{ aspectRatio: natural ?? props.ratio }}
        onMouseEnter={() => {
          if (shouldReduceMotion) return
          const el = videoRef.current
          if (!el || !el.paused) return
          el.muted = true
          el.loop = true
          setHoverPlaying(true)
          void el.play().catch(() => setHoverPlaying(false))
        }}
        onMouseLeave={() => {
          const el = videoRef.current
          if (!el || !hoverPlaying) return
          el.pause()
          el.muted = false
          el.loop = false
          setHoverPlaying(false)
        }}
      >
        <video
          ref={videoRef}
          controls
          preload='metadata'
          className='absolute inset-0 size-full'
          src={video.src}
          onPlay={() => {
            if (!videoRef.current?.muted) setHoverPlaying(false)
          }}
          onLoadedMetadata={(event) => {
            const element = event.currentTarget
            if (element.videoWidth > 0 && element.videoHeight > 0) {
              setNatural(element.videoWidth / element.videoHeight)
            }
          }}
        >
          {t('Your browser does not support video playback.')}
        </video>

        {chargeLabel && (
          <span className='bg-background/80 text-foreground/90 text-3xs pointer-events-none absolute top-2 left-2 z-10 rounded-full px-2 py-0.5 tabular-nums shadow-xs backdrop-blur-md'>
            {chargeLabel}
          </span>
        )}

        <div className='pointer-events-none absolute top-2 right-2 z-10 flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'>
          {props.onContinueFromFrame ? (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Continue')}
              title={t(
                'Use the last frame of this video as the first frame of a new one'
              )}
              loading={readingFrame}
              onClick={() => void continueFromFrame()}
            >
              {readingFrame ? null : <StepForward className='size-3.5' />}
            </Button>
          ) : null}
          {props.onRemix && props.run.taskId ? (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Remix')}
              title={t('Remix this video with a new prompt')}
              onClick={() =>
                props.onRemix?.(
                  props.run.taskId as string,
                  props.run.prompt ?? ''
                )
              }
            >
              <Wand2 className='size-3.5' aria-hidden='true' />
            </Button>
          ) : null}
          {props.onToggleFavorite ? (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={
                props.run.favorite ? t('Remove favorite') : t('Favorite')
              }
              title={props.run.favorite ? t('Remove favorite') : t('Favorite')}
              onClick={props.onToggleFavorite}
            >
              <Heart
                weight={props.run.favorite ? 'fill' : 'regular'}
                className={cn(
                  'size-3.5',
                  props.run.favorite && 'text-destructive'
                )}
              />
            </Button>
          ) : null}
          {props.onInspect ? (
            <Button
              type='button'
              size='icon-sm'
              variant='secondary'
              className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
              aria-label={t('Inspect recipe')}
              title={t('Inspect recipe')}
              onClick={props.onInspect}
            >
              <Info className='size-3.5' />
            </Button>
          ) : null}
          <Button
            type='button'
            size='icon-sm'
            variant='secondary'
            className='bg-background/85 text-foreground hover:bg-background pointer-events-auto size-7 rounded-full shadow-xs backdrop-blur-md'
            aria-label={t('Download video')}
            title={t('Download video')}
            disabled={props.downloading}
            onClick={() => props.onDownload(video.src)}
          >
            <TileActionIcon downloading={props.downloading} done={false} />
          </Button>
        </div>
      </div>
      {props.caption && (
        <figcaption className='text-muted-foreground text-2xs line-clamp-1 px-0.5'>
          {props.caption}
        </figcaption>
      )}
    </figure>
  )
}

export function AudioResultRow(props: {
  run: StudioRunSummary
  caption?: string
  downloading: boolean
  onDownload: () => void
  onPin?: () => void
  onToggleFavorite?: () => void
  onInspect?: () => void
}) {
  const { t } = useTranslation()
  const transcript = parseTranscript(props.run.prompt)
  let body: React.ReactNode
  if (transcript) {
    body = <TranscriptCard transcript={transcript} />
  } else if (!props.run.resultUrl) {
    body = (
      <p className='text-muted-foreground border-border/70 bg-muted/30 rounded-xl border border-dashed px-3 py-3 text-center text-xs'>
        {t('Result is no longer available.')}
      </p>
    )
  } else {
    body = (
      <AudioPlayer
        src={props.run.resultUrl}
        caption={props.caption}
        downloading={props.downloading}
        onDownload={props.onDownload}
        onPin={props.onPin}
      />
    )
  }
  if (!props.onToggleFavorite && !props.onInspect) {
    return body
  }
  return (
    <div className='flex items-center gap-1.5'>
      <div className='min-w-0 flex-1'>{body}</div>
      {props.onToggleFavorite && (
        <Button
          type='button'
          size='icon-sm'
          variant='ghost'
          className='text-muted-foreground hover:text-foreground shrink-0'
          aria-label={props.run.favorite ? t('Remove favorite') : t('Favorite')}
          title={props.run.favorite ? t('Remove favorite') : t('Favorite')}
          onClick={props.onToggleFavorite}
        >
          <Heart
            weight={props.run.favorite ? 'fill' : 'regular'}
            className={cn('size-3.5', props.run.favorite && 'text-destructive')}
          />
        </Button>
      )}
      {props.onInspect && (
        <Button
          type='button'
          size='icon-sm'
          variant='ghost'
          className='text-muted-foreground hover:text-foreground shrink-0'
          aria-label={t('Inspect recipe')}
          title={t('Inspect recipe')}
          onClick={props.onInspect}
        >
          <Info className='size-3.5' />
        </Button>
      )}
    </div>
  )
}
