import { motion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Check, Download, Heart, Info, Repeat2, Trash2 } from '@/components/icons'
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

/** One library result: the media, its prompt, recipe metadata, and actions. */
export function LibraryTile(props: {
  run: PlaygroundRun
  summary: StudioRunSummary
  onOpen: () => void
  onReuse: () => void
  onInspect?: () => void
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
      <button
        type='button'
        onClick={canSelect ? props.onToggleSelect : props.onOpen}
        aria-pressed={canSelect ? Boolean(props.selected) : undefined}
        className='focus-visible:ring-ring relative block w-full overflow-hidden rounded-xl outline-none focus-visible:ring-2'
        aria-label={canSelect ? t('Select result') : t('Open image')}
      >
        <img
          src={persistedUrl}
          alt={run.prompt}
          loading='lazy'
          className='bg-muted duration-page aspect-square w-full object-cover transition-transform group-hover:scale-[1.03]'
        />
        {canSelect && (
          <span
            aria-hidden='true'
            className={cn(
              'absolute top-2 left-2 flex size-5 items-center justify-center rounded-full border shadow-sm',
              props.selected
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-white/70 bg-black/45 text-transparent'
            )}
          >
            <Check className='size-3.5' />
          </span>
        )}
      </button>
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
      />
    )
  } else {
    media = <ExpiredResult />
  }

  return (
    <motion.article
      {...MOTION_VARIANTS.cardItem}
      whileHover={{ y: -2 }}
      transition={MOTION_SPRING.smooth}
      className={cn(
        'group border-border/70 bg-card relative flex flex-col gap-2.5 rounded-2xl border p-2 shadow-xs',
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
      <div className='flex min-h-0 flex-1 flex-col gap-1.5 px-1'>
        <p className='text-foreground line-clamp-2 text-xs leading-relaxed'>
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
        <div className='text-muted-foreground text-2xs mt-auto flex items-center gap-1'>
          <span className='min-w-0 flex-1 truncate font-mono'>{run.model}</span>
          <span className='shrink-0'>{formatDate(run.created_at)}</span>
        </div>
        <div className='flex items-center gap-0.5'>
          <Button
            variant='ghost'
            size='sm'
            className='h-7 min-w-0 flex-1 gap-1 px-2 text-xs'
            onClick={props.onReuse}
          >
            <Repeat2 className='size-3.5 shrink-0' aria-hidden='true' />
            <span className='truncate'>{t('Reuse')}</span>
          </Button>
          {props.onToggleFavorite && (
            <Button
              variant='ghost'
              size='icon'
              className='size-7 shrink-0'
              aria-label={
                run.favorite ? t('Remove favorite') : t('Favorite')
              }
              title={run.favorite ? t('Remove favorite') : t('Favorite')}
              onClick={props.onToggleFavorite}
            >
              <Heart
                className={cn(
                  'size-3.5',
                  run.favorite && 'fill-destructive text-destructive'
                )}
              />
            </Button>
          )}
          {props.onInspect && (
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
          {persistedUrl && run.modality === 'image' && (
            <Button
              variant='ghost'
              size='icon'
              className='size-7 shrink-0'
              disabled={downloading}
              aria-label={t('Download')}
              onClick={() => download(persistedUrl, 'image')}
            >
              <Download className='size-3.5' />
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
