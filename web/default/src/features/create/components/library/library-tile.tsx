import { motion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Check,
  Download,
  Heart,
  Info,
  Repeat2,
  Trash2,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import type { PlaygroundRun } from '@/features/playground/api'
import { downloadGeneratedMedia } from '@/features/playground/lib/download-generated-media'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import { persistedStudioResultUrl } from '@/features/playground/lib/studio/studio-selection'
import { MOTION_SPRING, MOTION_VARIANTS } from '@/lib/motion'
import { cn } from '@/lib/utils'

import { parseTranscript } from '../../lib/transcript'
import { AudioPlayer } from '../feed/audio-player'
import { VideoResultTile } from '../feed/studio-tiles'
import { TranscriptCard } from '../feed/transcript-card'

function formatDate(seconds: number): string {
  if (!seconds) return ''
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(seconds * 1000))
}

/**
 * One library result in either natural-aspect Masonry or uniform Grid layout:
 * edge-to-edge media frame with hover glass actions and a quiet prompt footer.
 */
export function LibraryTile(props: {
  run: PlaygroundRun
  summary: StudioRunSummary
  masonry?: boolean
  onOpen: () => void
  onReuse: () => void
  onInspect?: () => void
  onPinAudio?: () => void
  onToggleFavorite?: () => void
  onDelete?: () => void
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: () => void
}) {
  const { t } = useTranslation()
  const [downloading, setDownloading] = useState(false)
  const run = props.run
  const persistedUrl = persistedStudioResultUrl(props.summary)
  const transcript =
    run.modality === 'audio' ? parseTranscript(run.prompt) : null
  const isImage = run.modality === 'image' && Boolean(persistedUrl)
  const canSelect = Boolean(props.selectable)
  const tags = props.summary.tags ?? []

  const download = (src: string, kind: 'image' | 'video' | 'audio') => {
    const extension = { image: 'png', video: 'mp4', audio: 'mp3' }[kind]
    setDownloading(true)
    void downloadGeneratedMedia(
      src,
      `boxai-${run.id}.${extension}`,
      kind
    ).finally(() => setDownloading(false))
  }

  let media: React.ReactNode = null
  if (run.modality === 'image') {
    media = persistedUrl ? (
      <div className='relative overflow-hidden'>
        <button
          type='button'
          onClick={canSelect ? props.onToggleSelect : props.onOpen}
          aria-pressed={canSelect ? Boolean(props.selected) : undefined}
          className='focus-visible:ring-ring relative block w-full overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset'
          aria-label={canSelect ? t('Select result') : t('Open image')}
        >
          <img
            src={persistedUrl}
            alt={run.prompt}
            loading='lazy'
            className={cn(
              'bg-muted duration-page w-full object-cover transition-transform group-hover:scale-[1.02]',
              props.masonry ? 'h-auto' : 'aspect-square'
            )}
          />
          {canSelect && (
            <span
              aria-hidden='true'
              className={cn(
                'absolute top-2.5 left-2.5 flex size-5 items-center justify-center rounded-full border shadow-sm',
                props.selected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-white/70 bg-black/45 text-transparent'
              )}
            >
              <Check className='size-3.5' />
            </span>
          )}
        </button>

        {!canSelect && (
          <>
            <div className='pointer-events-none absolute top-2 right-2 flex items-center gap-1'>
              {props.onToggleFavorite && (
                <button
                  type='button'
                  aria-label={
                    run.favorite ? t('Remove favorite') : t('Favorite')
                  }
                  title={run.favorite ? t('Remove favorite') : t('Favorite')}
                  onClick={props.onToggleFavorite}
                  className={cn(
                    'bg-background/85 text-foreground hover:bg-background duration-control pointer-events-auto flex size-7 items-center justify-center rounded-full shadow-xs backdrop-blur-md transition-opacity',
                    run.favorite
                      ? 'opacity-100'
                      : 'opacity-90 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
                  )}
                >
                  <Heart
                    weight={run.favorite ? 'fill' : 'regular'}
                    className={cn(
                      'size-3.5',
                      run.favorite && 'text-destructive'
                    )}
                  />
                </button>
              )}
              {props.onInspect && (
                <button
                  type='button'
                  aria-label={t('Inspect recipe')}
                  title={t('Inspect recipe')}
                  onClick={props.onInspect}
                  className='bg-background/85 text-foreground hover:bg-background duration-control pointer-events-auto flex size-7 items-center justify-center rounded-full opacity-90 shadow-xs backdrop-blur-md transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
                >
                  <Info className='size-3.5' />
                </button>
              )}
              <button
                type='button'
                disabled={downloading}
                aria-label={t('Download')}
                title={t('Download')}
                onClick={() => download(persistedUrl, 'image')}
                className='bg-background/85 text-foreground hover:bg-background duration-control pointer-events-auto flex size-7 items-center justify-center rounded-full opacity-90 shadow-xs backdrop-blur-md transition-opacity disabled:opacity-50 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
              >
                <Download className='size-3.5' />
              </button>
              {props.onDelete && (
                <button
                  type='button'
                  aria-label={t('Delete')}
                  title={t('Delete')}
                  onClick={props.onDelete}
                  className='bg-background/85 text-foreground hover:bg-destructive hover:text-destructive-foreground duration-control pointer-events-auto flex size-7 items-center justify-center rounded-full opacity-90 shadow-xs backdrop-blur-md transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
                >
                  <Trash2 className='size-3.5' />
                </button>
              )}
            </div>

            <button
              type='button'
              onClick={props.onReuse}
              className='bg-background/85 text-foreground hover:bg-background duration-control text-3xs absolute bottom-2 left-2 flex items-center gap-1 rounded-full px-2.5 py-1 font-medium opacity-95 shadow-xs backdrop-blur-md transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
            >
              <Repeat2 className='size-3' aria-hidden='true' />
              {t('Reuse')}
            </button>
          </>
        )}
      </div>
    ) : (
      <ExpiredResult />
    )
  } else if (run.modality === 'video') {
    media = (
      <VideoResultTile
        run={props.summary}
        ratio={16 / 9}
        downloading={downloading}
        onDownload={(src) => download(src, 'video')}
        onToggleFavorite={props.onToggleFavorite}
        onInspect={props.onInspect}
      />
    )
  } else if (transcript) {
    media = <TranscriptCard transcript={transcript} preview />
  } else if (persistedUrl) {
    media = (
      <AudioPlayer
        src={persistedUrl}
        downloading={downloading}
        onDownload={() => download(persistedUrl, 'audio')}
        onPin={props.onPinAudio}
      />
    )
  } else {
    media = <ExpiredResult />
  }

  return (
    <motion.article
      {...MOTION_VARIANTS.cardItem}
      transition={MOTION_SPRING.smooth}
      className={cn(
        'group border-border/65 bg-card relative flex flex-col overflow-hidden rounded-2xl border shadow-xs',
        !isImage && 'gap-2 p-2',
        props.masonry && 'mb-3 break-inside-avoid',
        canSelect &&
          props.selected &&
          'border-primary/60 ring-primary/40 ring-2'
      )}
    >
      {canSelect && !isImage && (
        <button
          type='button'
          role='checkbox'
          aria-checked={Boolean(props.selected)}
          aria-label={t('Select result')}
          onClick={props.onToggleSelect}
          className={cn(
            'absolute top-3 left-3 z-10 flex size-5 items-center justify-center rounded-full border shadow-sm',
            props.selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-background/90 text-transparent'
          )}
        >
          <Check className='size-3.5' />
        </button>
      )}
      {media}
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-1',
          isImage ? 'px-3 py-2.5' : 'px-1 pb-0.5'
        )}
      >
        <p className='text-foreground/90 line-clamp-1 text-xs'>
          {transcript
            ? `${t('Transcript')} · ${transcript.source}`
            : run.prompt || t('No prompt')}
        </p>
        {(props.summary.folder || tags.length > 0) && (
          <div className='flex flex-wrap gap-1'>
            {props.summary.folder && (
              <span className='bg-muted text-foreground/80 text-3xs rounded px-1.5 py-0.5 font-medium'>
                {props.summary.folder}
              </span>
            )}
            {tags.slice(0, 2).map((tag) => (
              <span
                key={tag}
                className='bg-primary/10 text-primary text-3xs rounded px-1.5 py-0.5'
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        <div className='text-muted-foreground text-3xs mt-auto flex items-center gap-1'>
          <span className='min-w-0 flex-1 truncate font-mono'>{run.model}</span>
          <span className='shrink-0'>{formatDate(run.created_at)}</span>
        </div>

        {!isImage && (
          <div className='mt-0.5 flex items-center gap-0.5'>
            <Button
              variant='ghost'
              size='sm'
              className='h-7 min-w-0 flex-1 gap-1 px-2 text-xs'
              onClick={props.onReuse}
            >
              <Repeat2 className='size-3.5 shrink-0' aria-hidden='true' />
              <span className='truncate'>{t('Reuse')}</span>
            </Button>
            {run.modality !== 'video' && props.onToggleFavorite && (
              <Button
                variant='ghost'
                size='icon'
                className='size-7 shrink-0'
                aria-label={run.favorite ? t('Remove favorite') : t('Favorite')}
                title={run.favorite ? t('Remove favorite') : t('Favorite')}
                onClick={props.onToggleFavorite}
              >
                <Heart
                  weight={run.favorite ? 'fill' : 'regular'}
                  className={cn('size-3.5', run.favorite && 'text-destructive')}
                />
              </Button>
            )}
            {run.modality !== 'video' && props.onInspect && (
              <Button
                variant='ghost'
                size='icon'
                className='size-7 shrink-0'
                aria-label={t('Inspect recipe')}
                title={t('Inspect recipe')}
                onClick={props.onInspect}
              >
                <Info className='size-3.5' />
              </Button>
            )}
            {props.onDelete && (
              <Button
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7 shrink-0'
                aria-label={t('Delete')}
                title={t('Delete')}
                onClick={props.onDelete}
              >
                <Trash2 className='size-3.5' />
              </Button>
            )}
          </div>
        )}
      </div>
    </motion.article>
  )
}

function ExpiredResult() {
  const { t } = useTranslation()
  return (
    <p className='border-border/70 bg-muted/30 text-muted-foreground flex aspect-square items-center justify-center rounded-xl border border-dashed px-3 text-center text-xs'>
      {t('Result is no longer available.')}
    </p>
  )
}
