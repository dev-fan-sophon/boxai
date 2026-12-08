import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Heart,
  ImagePlus,
  LayoutDashboard,
  Loader2,
  Maximize2,
  Repeat2,
  Sparkles,
  StepForward,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  updatePlaygroundRun,
  type PlaygroundRun,
} from '@/features/playground/api'
import { downloadGeneratedMedia } from '@/features/playground/lib/download-generated-media'
import { useLgUp } from '@/hooks'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { MOTION_SPRING } from '@/lib/motion'
import { cn } from '@/lib/utils'

import { isStudioKeyClaimed } from '../../hooks/use-studio-shortcuts'
import { parseRunParams } from '../../lib/runs'
import { parseTranscript } from '../../lib/transcript'
import { resolveVideoLastFrame } from '../../lib/video-last-frame'

export type InspectableRun = {
  id: number
  modality: 'image' | 'video' | 'audio'
  model: string
  prompt: string
  resultUrl?: string
  assetId?: number
  taskId?: string
  quota?: number
  paramsJson?: string
  favorite?: boolean
  tags?: string[]
  folder?: string
  createdAt?: number
}

function formatRunTimestamp(ms?: number): string {
  if (!ms) return ''
  return new Intl.DateTimeFormat(getCurrentIntlLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms))
}

/** Readable labels for the recipe keys Studio stores with each run. */
function paramLabels(t: (key: string) => string): Record<string, string> {
  return {
    size: t('Size'),
    aspectRatio: t('Aspect ratio'),
    resolution: t('Resolution'),
    quality: t('Quality'),
    background: t('Background'),
    outputFormat: t('Output format'),
    seed: t('Seed'),
    negativePrompt: t('Negative prompt'),
    duration: t('Duration'),
    generateAudio: t('Generate audio'),
    watermark: t('Watermark'),
    cameraControl: t('Camera control'),
    audioTool: t('Audio tool'),
    voice: t('Voice'),
    speed: t('Speed'),
    format: t('Format'),
    emotion: t('Emotion'),
    pitch: t('Pitch'),
    volume: t('Volume'),
    languageBoost: t('Language boost'),
    stability: t('Stability'),
    similarity: t('Similarity'),
    style: t('Style'),
    dialogueMode: t('Dialogue mode'),
    sfxDuration: t('Duration'),
    musicLengthSeconds: t('Length (seconds)'),
    musicInstrumental: t('Instrumental'),
    sttLanguage: t('Language'),
    remixedFrom: t('Remixed from'),
  }
}

function formatParamValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number' || typeof value === 'string') {
    return String(value)
  }
  return JSON.stringify(value)
}

function InspectorBody(props: {
  run: InspectableRun
  canEditCloud?: boolean
  hasPrev?: boolean
  hasNext?: boolean
  onPrev?: () => void
  onNext?: () => void
  onClose: () => void
  onOpenLightbox?: () => void
  onReuse?: (prompt: string, params: Record<string, unknown> | null) => void
  onUseAsReference?: () => void
  onVary?: () => void
  onContinueFromFrame?: (frameUrl: string) => void
  onSendToCanvas?: () => void
  onUpdated?: (updated: PlaygroundRun) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const run = props.run
  const [favorite, setFavorite] = useState(Boolean(run.favorite))
  const [folder, setFolder] = useState(run.folder ?? '')
  // Compared by value: callers rebuild the run (and its tags array) on every
  // render, which must not wipe folder or tag edits in progress.
  const savedTags = (run.tags ?? []).join(', ')
  const [tagsText, setTagsText] = useState(savedTags)
  const [downloading, setDownloading] = useState(false)
  const [continuing, setContinuing] = useState(false)

  useEffect(() => {
    setFavorite(Boolean(run.favorite))
    setFolder(run.folder ?? '')
    setTagsText(savedTags)
  }, [run.id, run.favorite, run.folder, savedTags])

  const saveMutation = useMutation({
    mutationFn: (input: {
      id: number
      favorite?: boolean
      folder?: string
      tags?: string[]
    }) =>
      updatePlaygroundRun(input.id, {
        favorite: input.favorite,
        folder: input.folder,
        tags: input.tags,
      }),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
      props.onUpdated?.(updated)
      toast.success(t('Saved'))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Update failed'))
    },
  })

  const labels = paramLabels(t)
  const params = parseRunParams(run.paramsJson)
  const paramEntries = params
    ? Object.entries(params).filter(
        ([, val]) => val !== undefined && val !== null && val !== ''
      )
    : []
  const transcript =
    run.modality === 'audio' ? parseTranscript(run.prompt) : null
  const displayPrompt = transcript
    ? transcript.segments.map((segment) => segment.text).join('\n')
    : run.prompt
  const canPersist = Boolean(props.canEditCloud && run.id > 0)

  const toggleFavorite = () => {
    const next = !favorite
    setFavorite(next)
    if (canPersist) {
      saveMutation.mutate({ id: run.id, favorite: next })
    }
  }

  const saveOrganization = () => {
    if (!canPersist) return
    const tags = tagsText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    saveMutation.mutate({
      id: run.id,
      folder: folder.trim(),
      tags,
    })
  }

  const downloadSrc =
    run.resultUrl ||
    (run.modality === 'video' && run.taskId
      ? `/v1/videos/${run.taskId}/content`
      : '')

  const handleDownload = () => {
    if (!downloadSrc || downloading) return
    setDownloading(true)
    const ext = { image: 'png', video: 'mp4', audio: 'mp3' }[run.modality]
    void downloadGeneratedMedia(
      downloadSrc,
      `boxai-${Math.abs(run.id) || Date.now()}.${ext}`,
      run.modality
    ).finally(() => setDownloading(false))
  }

  const handleContinue = async () => {
    if (!props.onContinueFromFrame || continuing) return
    setContinuing(true)
    try {
      const frame = await resolveVideoLastFrame({
        taskId: run.taskId,
        videoSrc: downloadSrc || undefined,
      })
      props.onContinueFromFrame(frame)
    } catch {
      toast.error(t('Could not read the last frame of this video.'))
    } finally {
      setContinuing(false)
    }
  }

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <header className='border-border/60 flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3'>
        <div className='flex items-center gap-1'>
          {props.onPrev || props.onNext ? (
            <>
              <Button
                type='button'
                size='icon-xs'
                variant='ghost'
                disabled={!props.hasPrev}
                aria-label={t('Previous')}
                title={t('Previous')}
                onClick={props.onPrev}
              >
                <ChevronLeft className='size-3.5' />
              </Button>
              <Button
                type='button'
                size='icon-xs'
                variant='ghost'
                disabled={!props.hasNext}
                aria-label={t('Next')}
                title={t('Next')}
                onClick={props.onNext}
              >
                <ChevronRight className='size-3.5' />
              </Button>
            </>
          ) : null}
          <span className='text-foreground px-1 text-xs font-semibold'>
            {t('Run details')}
          </span>
        </div>
        <Button
          type='button'
          size='icon-xs'
          variant='ghost'
          aria-label={t('Close')}
          onClick={props.onClose}
        >
          <X className='size-3.5' />
        </Button>
      </header>

      <div className='min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3.5'>
        {run.modality === 'image' && run.resultUrl ? (
          <div className='group border-border/60 bg-muted/40 relative overflow-hidden rounded-xl border'>
            <img
              src={run.resultUrl}
              alt={displayPrompt || t('Generated image')}
              className='max-h-72 w-full object-contain'
            />
            {props.onOpenLightbox && (
              <Button
                type='button'
                size='icon-xs'
                variant='secondary'
                className='bg-background/85 text-foreground hover:bg-background absolute top-2 right-2 shadow-sm backdrop-blur-md'
                aria-label={t('View full image')}
                title={t('View full image')}
                onClick={props.onOpenLightbox}
              >
                <Maximize2 className='size-3.5' />
              </Button>
            )}
          </div>
        ) : null}

        {run.modality === 'video' && downloadSrc ? (
          // oxlint-disable-next-line jsx-a11y/media-has-caption -- user generated video
          <video
            controls
            preload='metadata'
            src={downloadSrc}
            className='max-h-64 w-full rounded-xl bg-black'
          />
        ) : null}

        {run.modality === 'audio' && run.resultUrl ? (
          // oxlint-disable-next-line jsx-a11y/media-has-caption -- user generated audio
          <audio
            controls
            preload='metadata'
            src={run.resultUrl}
            className='w-full'
          />
        ) : null}

        <div className='flex flex-wrap items-center gap-1.5 text-xs'>
          <span className='bg-muted text-foreground text-2xs rounded-md px-2 py-0.5 font-mono'>
            {run.model}
          </span>
          <span className='bg-muted/60 text-muted-foreground text-3xs rounded-md px-2 py-0.5 uppercase'>
            {run.modality}
          </span>
          {run.createdAt ? (
            <span className='text-muted-foreground text-3xs ml-auto tabular-nums'>
              {formatRunTimestamp(run.createdAt)}
            </span>
          ) : null}
        </div>

        <div className='flex flex-wrap gap-1.5'>
          {props.onReuse && !transcript && (
            <Button
              type='button'
              size='sm'
              className='flex-1 gap-1.5'
              onClick={() => props.onReuse?.(run.prompt, params)}
            >
              <Repeat2 className='size-3.5' aria-hidden='true' />
              {t('Reuse recipe')}
            </Button>
          )}
          {props.onUseAsReference && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={t('Use as reference')}
              title={t('Use as reference')}
              onClick={props.onUseAsReference}
            >
              <ImagePlus className='size-3.5' aria-hidden='true' />
            </Button>
          )}
          {props.onVary && !transcript && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={t('Vary')}
              title={t('Vary')}
              onClick={props.onVary}
            >
              <Sparkles className='size-3.5' aria-hidden='true' />
            </Button>
          )}
          {props.onContinueFromFrame && run.modality === 'video' && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={t('Continue')}
              title={t(
                'Use the last frame of this video as the first frame of a new one'
              )}
              disabled={continuing}
              onClick={() => void handleContinue()}
            >
              {continuing ? (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              ) : (
                <StepForward className='size-3.5' aria-hidden='true' />
              )}
            </Button>
          )}
          {props.onSendToCanvas && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={t('Send to canvas')}
              title={t('Send to canvas')}
              onClick={props.onSendToCanvas}
            >
              <LayoutDashboard className='size-3.5' aria-hidden='true' />
            </Button>
          )}
          {downloadSrc && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={t('Download')}
              title={t('Download')}
              disabled={downloading}
              onClick={handleDownload}
            >
              {downloading ? (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              ) : (
                <Download className='size-3.5' aria-hidden='true' />
              )}
            </Button>
          )}
        </div>

        <div className='space-y-1.5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-2xs font-medium tracking-wider uppercase'>
              {t('Prompt')}
            </span>
            {displayPrompt && (
              <Button
                type='button'
                size='xs'
                variant='ghost'
                className='text-2xs h-6 gap-1 px-1.5'
                onClick={() => {
                  void navigator.clipboard.writeText(displayPrompt)
                  toast.success(t('Copied'))
                }}
              >
                <Copy className='size-3' aria-hidden='true' />
                {t('Copy')}
              </Button>
            )}
          </div>
          <p className='border-border/60 bg-muted/25 max-h-40 overflow-y-auto rounded-xl border px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap'>
            {displayPrompt || t('(no prompt)')}
          </p>
        </div>

        {paramEntries.length > 0 && (
          <div className='space-y-1.5'>
            <span className='text-muted-foreground text-2xs font-medium tracking-wider uppercase'>
              {t('Parameters')}
            </span>
            <dl className='grid grid-cols-2 gap-1.5'>
              {paramEntries.map(([key, value]) => (
                <div
                  key={key}
                  className='border-border/60 bg-muted/20 rounded-lg border px-2.5 py-1.5'
                >
                  <dt className='text-muted-foreground text-3xs truncate'>
                    {labels[key] ?? key}
                  </dt>
                  <dd className='text-foreground truncate text-xs font-medium tabular-nums'>
                    {formatParamValue(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {canPersist && (
          <div className='border-border/60 bg-muted/15 space-y-2.5 rounded-xl border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-xs font-medium'>{t('Organize')}</span>
              <Button
                type='button'
                size='xs'
                variant={favorite ? 'secondary' : 'ghost'}
                disabled={saveMutation.isPending}
                onClick={toggleFavorite}
              >
                <Heart
                  className={cn(
                    'size-3.5',
                    favorite && 'fill-destructive text-destructive'
                  )}
                  aria-hidden='true'
                />
                {favorite ? t('Favorited') : t('Favorite')}
              </Button>
            </div>
            <div className='grid gap-2'>
              <div className='space-y-1'>
                <Label htmlFor='inspect-run-folder' className='text-2xs'>
                  {t('Folder')}
                </Label>
                <Input
                  id='inspect-run-folder'
                  value={folder}
                  onChange={(event) => setFolder(event.target.value)}
                  placeholder={t('e.g. hero-shots')}
                  className='h-8 text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label htmlFor='inspect-run-tags' className='text-2xs'>
                  {t('Tags (comma separated)')}
                </Label>
                <Input
                  id='inspect-run-tags'
                  value={tagsText}
                  onChange={(event) => setTagsText(event.target.value)}
                  placeholder={t('portrait, studio, v2')}
                  className='h-8 text-xs'
                />
              </div>
            </div>
            <div className='flex justify-end'>
              <Button
                type='button'
                size='xs'
                variant='secondary'
                disabled={saveMutation.isPending}
                onClick={saveOrganization}
              >
                {saveMutation.isPending && (
                  <Loader2 className='size-3 animate-spin' aria-hidden='true' />
                )}
                {t('Save details')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Non-blocking slide-in Studio Inspector: renders inline on desktop (`lg+`)
 * beside the gallery stage so results remain clickable and comparable, and as a
 * right sheet on smaller viewports. Supports ← / → keyboard navigation.
 */
export function StudioInspectorPanel(props: {
  run: InspectableRun | null
  canEditCloud?: boolean
  hasPrev?: boolean
  hasNext?: boolean
  onPrev?: () => void
  onNext?: () => void
  onClose: () => void
  onOpenLightbox?: () => void
  onReuse?: (prompt: string, params: Record<string, unknown> | null) => void
  onUseAsReference?: () => void
  onVary?: () => void
  onContinueFromFrame?: (frameUrl: string) => void
  onSendToCanvas?: () => void
  onUpdated?: (updated: PlaygroundRun) => void
}) {
  const { t } = useTranslation()
  const isDesktop = useLgUp()
  const run = props.run

  const propsRef = useRef(props)
  useEffect(() => {
    propsRef.current = props
  })
  const open = run !== null
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (isStudioKeyClaimed(event)) return
      // Arrow keys belong to focused radio groups, sliders and tab lists.
      const role = (event.target as HTMLElement | null)?.getAttribute?.('role')
      const ownsArrows = role === 'radio' || role === 'slider' || role === 'tab'
      const current = propsRef.current
      if (event.key === 'ArrowLeft' && !ownsArrows && current.hasPrev) {
        event.preventDefault()
        current.onPrev?.()
      } else if (event.key === 'ArrowRight' && !ownsArrows && current.hasNext) {
        event.preventDefault()
        current.onNext?.()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        current.onClose()
      }
    }
    // Capture phase: the inspector is the innermost Studio layer.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  if (isDesktop) {
    return (
      <AnimatePresence initial={false}>
        {run ? (
          <motion.aside
            key='studio-inspector-desktop'
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={MOTION_SPRING.smooth}
            aria-label={t('Run details')}
            className='border-border/60 bg-card/95 supports-backdrop-filter:bg-card/85 flex h-full w-88 shrink-0 flex-col border-l backdrop-blur-xl xl:w-96'
          >
            <InspectorBody
              run={run}
              canEditCloud={props.canEditCloud}
              hasPrev={props.hasPrev}
              hasNext={props.hasNext}
              onPrev={props.onPrev}
              onNext={props.onNext}
              onClose={props.onClose}
              onOpenLightbox={props.onOpenLightbox}
              onReuse={props.onReuse}
              onUseAsReference={props.onUseAsReference}
              onVary={props.onVary}
              onContinueFromFrame={props.onContinueFromFrame}
              onSendToCanvas={props.onSendToCanvas}
              onUpdated={props.onUpdated}
            />
          </motion.aside>
        ) : null}
      </AnimatePresence>
    )
  }

  return (
    <Sheet
      open={run !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <SheetContent
        side='right'
        showCloseButton={false}
        className='w-full max-w-md p-0'
      >
        <SheetHeader className='sr-only'>
          <SheetTitle>{t('Run details')}</SheetTitle>
        </SheetHeader>
        {run && (
          <InspectorBody
            run={run}
            canEditCloud={props.canEditCloud}
            hasPrev={props.hasPrev}
            hasNext={props.hasNext}
            onPrev={props.onPrev}
            onNext={props.onNext}
            onClose={props.onClose}
            onOpenLightbox={props.onOpenLightbox}
            onReuse={props.onReuse}
            onUseAsReference={props.onUseAsReference}
            onVary={props.onVary}
            onContinueFromFrame={props.onContinueFromFrame}
            onSendToCanvas={props.onSendToCanvas}
            onUpdated={props.onUpdated}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}
