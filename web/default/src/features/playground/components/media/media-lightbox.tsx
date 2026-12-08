import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Info,
  Loader2,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { getCurrentIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import {
  downloadGeneratedMedia,
  retryGeneratedImage,
} from '../../lib/download-generated-media'

export type LightboxItemMeta = {
  model?: string
  prompt?: string
  aspectRatio?: string
  resolution?: string
  duration?: string
  createdAt?: number
  mediaType?: 'image' | 'video' | 'audio'
}

export type LightboxItem = {
  url: string
  alt?: string
  caption?: string
  downloadName?: string
  /** Private asset behind the URL, when the result was archived. */
  assetId?: number
  meta?: LightboxItemMeta
}

function DownloadIcon(props: { downloading: boolean; done: boolean }) {
  if (props.downloading) return <Loader2 className='size-4 animate-spin' />
  if (props.done) return <Check className='size-4' />
  return <Download className='size-4' />
}

function formatMetaTimestamp(timestamp?: number): string | null {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return null
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp
  return new Intl.DateTimeFormat(getCurrentIntlLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms))
}

type MediaLightboxProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: LightboxItem[]
  index: number
  onIndexChange: (index: number) => void
  /** Extra per-item actions rendered next to download (e.g. use as reference). */
  actions?: (item: LightboxItem, index: number) => ReactNode
}

/**
 * Full-screen media viewer for generated and attached images: constrained
 * natural-size display, keyboard navigation, download and open-original.
 */
export function MediaLightbox(props: MediaLightboxProps) {
  const { t } = useTranslation()
  const [downloading, setDownloading] = useState(false)
  const [downloadDone, setDownloadDone] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const count = props.items.length
  const index = Math.min(Math.max(props.index, 0), Math.max(count - 1, 0))
  const item = props.items[index]

  const meta = item?.meta
  const metaPrompt = meta?.prompt?.trim() || item?.caption?.trim() || ''
  const createdLabel = formatMetaTimestamp(meta?.createdAt)
  const hasInspectorData = Boolean(
    meta &&
    (meta.model ||
      metaPrompt ||
      meta.aspectRatio ||
      meta.resolution ||
      meta.duration ||
      createdLabel)
  )

  useEffect(() => {
    setDownloading(false)
    setDownloadDone(false)
  }, [index, props.open])

  useEffect(() => {
    if (!props.open) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable)
      if (
        !typing &&
        (event.key === 'i' || event.key === 'I') &&
        hasInspectorData
      ) {
        event.preventDefault()
        setInspectorOpen((prev) => !prev)
        return
      }
      if (count <= 1) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        props.onIndexChange((index - 1 + count) % count)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        props.onIndexChange((index + 1) % count)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [props, index, count, hasInspectorData])

  if (!item) return null

  const download = async () => {
    setDownloading(true)
    try {
      await downloadGeneratedMedia(
        item.url,
        item.downloadName || `image-${index + 1}`,
        'image'
      )
      setDownloadDone(true)
      toast.success(t('Download started'))
    } catch {
      toast.error(t('Download failed'))
    } finally {
      setDownloading(false)
    }
  }

  const copyPrompt = async () => {
    if (!metaPrompt) return
    try {
      await navigator.clipboard.writeText(metaPrompt)
      toast.success(t('Prompt copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  const canOpenOriginal =
    !item.url.startsWith('data:') && !item.url.startsWith('blob:')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          'top-0 left-0 h-dvh w-screen max-w-none translate-x-0 translate-y-0 sm:max-w-none',
          'block rounded-none border-0 bg-black/70 p-0 ring-0',
          'supports-backdrop-filter:bg-black/50 supports-backdrop-filter:backdrop-blur-lg'
        )}
      >
        <DialogTitle className='sr-only'>
          {item.alt || t('Image preview')}
        </DialogTitle>

        <div
          className={cn(
            'flex h-full w-full items-center justify-center p-4 pb-40 sm:p-12 sm:pb-44',
            inspectorOpen && hasInspectorData && 'md:pr-88'
          )}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              props.onOpenChange(false)
            }
          }}
        >
          <img
            key={item.url}
            src={item.url}
            onError={(event) => retryGeneratedImage(event.currentTarget)}
            alt={item.alt || t('Image preview')}
            className='max-h-full max-w-full rounded-lg object-contain shadow-2xl select-none'
            referrerPolicy='no-referrer'
            draggable={false}
          />
        </div>

        {count > 1 && (
          <span className='absolute top-4 left-4 rounded-full bg-black/50 px-2.5 py-1 text-xs text-white/90 tabular-nums backdrop-blur-sm'>
            {index + 1} / {count}
          </span>
        )}
        <div className='absolute top-3 right-3 flex items-center gap-2'>
          {hasInspectorData && (
            <Button
              size='sm'
              variant='ghost'
              className={cn(
                'rounded-full bg-black/50 text-white/90 backdrop-blur-sm hover:bg-black/70 hover:text-white',
                inspectorOpen && 'bg-white/20 text-white'
              )}
              aria-pressed={inspectorOpen}
              aria-label={t('Toggle metadata inspector')}
              title={`${t('Details')} (i)`}
              onClick={() => setInspectorOpen((prev) => !prev)}
            >
              <Info className='size-4' />
              <span className='hidden sm:inline'>{t('Details')}</span>
            </Button>
          )}
          <Button
            size='icon'
            variant='ghost'
            className='rounded-full bg-black/50 text-white/90 backdrop-blur-sm hover:bg-black/70 hover:text-white'
            aria-label={t('Close')}
            onClick={() => props.onOpenChange(false)}
          >
            <X className='size-5' />
          </Button>
        </div>

        {count > 1 && (
          <>
            <Button
              size='icon'
              variant='ghost'
              className='absolute top-1/2 left-3 -translate-y-1/2 rounded-full bg-black/50 text-white/90 backdrop-blur-sm hover:bg-black/70 hover:text-white sm:left-5'
              aria-label={t('Previous image')}
              onClick={() => props.onIndexChange((index - 1 + count) % count)}
            >
              <ChevronLeft className='size-6' />
            </Button>
            <Button
              size='icon'
              variant='ghost'
              className={cn(
                'absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-black/50 text-white/90 backdrop-blur-sm hover:bg-black/70 hover:text-white sm:right-5',
                inspectorOpen && hasInspectorData && 'md:right-84'
              )}
              aria-label={t('Next image')}
              onClick={() => props.onIndexChange((index + 1) % count)}
            >
              <ChevronRight className='size-6' />
            </Button>
          </>
        )}

        {inspectorOpen && hasInspectorData && meta && (
          <aside
            aria-label={t('Media metadata')}
            className='absolute inset-x-3 bottom-40 z-10 max-h-60 overflow-y-auto rounded-2xl border border-white/15 bg-black/80 p-4 text-xs text-white/90 shadow-2xl backdrop-blur-md md:inset-x-auto md:top-16 md:right-4 md:bottom-40 md:max-h-none md:w-76'
          >
            <div className='mb-3 flex items-center justify-between gap-2'>
              <span className='font-semibold text-white'>
                {t('Generation details')}
              </span>
              {createdLabel && (
                <span className='text-2xs text-white/60 tabular-nums'>
                  {createdLabel}
                </span>
              )}
            </div>
            <div className='space-y-3'>
              {meta.model && (
                <div className='space-y-1'>
                  <p className='text-2xs tracking-wider text-white/55 uppercase'>
                    {t('Model')}
                  </p>
                  <p className='font-mono text-xs text-white/95'>
                    {meta.model}
                  </p>
                </div>
              )}
              {(meta.aspectRatio || meta.resolution || meta.duration) && (
                <div className='flex flex-wrap gap-1.5'>
                  {meta.aspectRatio && (
                    <span className='text-2xs rounded-md bg-white/10 px-2 py-0.5 text-white/90'>
                      {t('Ratio')}: {meta.aspectRatio}
                    </span>
                  )}
                  {meta.resolution && (
                    <span className='text-2xs rounded-md bg-white/10 px-2 py-0.5 text-white/90'>
                      {meta.resolution}
                    </span>
                  )}
                  {meta.duration && (
                    <span className='text-2xs rounded-md bg-white/10 px-2 py-0.5 text-white/90'>
                      {meta.duration}
                    </span>
                  )}
                </div>
              )}
              {metaPrompt && (
                <div className='space-y-1.5'>
                  <div className='flex items-center justify-between gap-2'>
                    <p className='text-2xs tracking-wider text-white/55 uppercase'>
                      {t('Prompt')}
                    </p>
                    <Button
                      size='xs'
                      variant='ghost'
                      className='h-6 gap-1 rounded-md px-1.5 text-white/80 hover:bg-white/15 hover:text-white'
                      onClick={() => void copyPrompt()}
                    >
                      <Copy className='size-3' />
                      {t('Copy')}
                    </Button>
                  </div>
                  <p className='text-xs leading-relaxed whitespace-pre-wrap text-white/85'>
                    {metaPrompt}
                  </p>
                </div>
              )}
            </div>
          </aside>
        )}

        <div className='pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom,0px))] flex flex-col items-center gap-2 px-4'>
          {item.caption && !inspectorOpen && (
            <p className='pointer-events-auto line-clamp-2 max-w-2xl rounded-lg bg-black/40 px-3 py-1 text-center text-xs text-pretty text-white/80 backdrop-blur-sm'>
              {item.caption}
            </p>
          )}
          {count > 1 && (
            <div
              className='pointer-events-auto flex max-w-full [scrollbar-width:none] gap-1.5 overflow-x-auto rounded-xl bg-black/50 p-1.5 backdrop-blur-md [&::-webkit-scrollbar]:hidden'
              role='listbox'
              aria-label={t('Images')}
            >
              {props.items.map((thumb, thumbIndex) => (
                <button
                  // Items may repeat a URL; position identifies the thumbnail.
                  // eslint-disable-next-line react/no-array-index-key
                  key={`${thumb.url}-${thumbIndex}`}
                  type='button'
                  role='option'
                  aria-selected={thumbIndex === index}
                  aria-label={thumb.alt || `${thumbIndex + 1} / ${count}`}
                  onClick={() => props.onIndexChange(thumbIndex)}
                  className={cn(
                    'size-12 shrink-0 overflow-hidden rounded-md ring-2 transition-opacity outline-none focus-visible:ring-white',
                    thumbIndex === index
                      ? 'opacity-100 ring-white'
                      : 'opacity-60 ring-transparent hover:opacity-100'
                  )}
                >
                  <img
                    src={thumb.url}
                    alt=''
                    loading='lazy'
                    decoding='async'
                    referrerPolicy='no-referrer'
                    className='size-full object-cover'
                  />
                </button>
              ))}
            </div>
          )}
          <div className='pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-full bg-black/60 p-1.5 shadow-lg backdrop-blur-md'>
            <Button
              size='sm'
              variant='ghost'
              className='rounded-full text-white hover:bg-white/15 hover:text-white'
              disabled={downloading}
              onClick={() => void download()}
            >
              <DownloadIcon downloading={downloading} done={downloadDone} />
              {downloadDone ? t('Saved') : t('Download')}
            </Button>
            {canOpenOriginal && (
              <Button
                size='sm'
                variant='ghost'
                className='rounded-full text-white hover:bg-white/15 hover:text-white'
                onClick={() => window.open(item.url, '_blank', 'noopener')}
              >
                <ExternalLink className='size-4' />
                {t('Open original')}
              </Button>
            )}
            {props.actions?.(item, index)}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
