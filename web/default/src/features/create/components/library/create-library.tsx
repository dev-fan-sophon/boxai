import { useInfiniteQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import {
  CheckSquare,
  FolderDown,
  FolderOpen,
  LayoutDashboard,
  Loader2,
  LogIn,
  Repeat2,
  Search,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import {
  listPlaygroundTasks,
  type PlaygroundRun,
} from '@/features/playground/api'
import { MediaLightbox } from '@/features/playground/components/media/media-lightbox'
import { downloadGeneratedMediaZip } from '@/features/playground/lib/download-generated-media'
import { persistedStudioResultUrl } from '@/features/playground/lib/studio/studio-selection'
import { usePlaygroundStore } from '@/stores/playground-store'

import { isCreateTool, type CreateTool } from '../../constants'
import { useCreateWorkspace } from '../../context/workspace-context'
import { useSendToCanvas } from '../../hooks/use-send-to-canvas'
import { runToSummary } from '../../lib/runs'
import { LibraryTile } from './library-tile'

type LibraryFilter = 'all' | CreateTool

const PAGE_SIZE = 30
const SKELETON_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] as const

/**
 * Every result the user generated in the studio, newest first, across
 * projects. Reusing a prompt opens its tool with the prompt filled in.
 */
export function CreateLibrary() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const workspace = useCreateWorkspace()
  const setPrefill = usePlaygroundStore((state) => state.setPrefill)
  const { sendToCanvas, sending: sendingToCanvas } = useSendToCanvas()
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [search, setSearch] = useState('')
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [downloadingZip, setDownloadingZip] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  const query = useInfiniteQuery({
    queryKey: ['playground', 'runs', 'library', filter],
    queryFn: ({ pageParam }) =>
      listPlaygroundTasks({
        modality: filter === 'all' ? undefined : filter,
        p: pageParam,
        page_size: PAGE_SIZE,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) =>
      pages.length * PAGE_SIZE < lastPage.runTotal
        ? pages.length + 1
        : undefined,
    enabled: workspace.isAuthenticated,
  })

  const runs = useMemo(
    () =>
      (query.data?.pages.flatMap((page) => page.runs) ?? []).filter((run) =>
        isCreateTool(run.modality)
      ),
    [query.data]
  )

  const trimmedQuery = search.trim().toLowerCase()
  const filteredRuns = useMemo(() => {
    if (!trimmedQuery) return runs
    return runs.filter(
      (run) =>
        run.prompt.toLowerCase().includes(trimmedQuery) ||
        run.model.toLowerCase().includes(trimmedQuery)
    )
  }, [runs, trimmedQuery])

  const images = useMemo(
    () =>
      filteredRuns.flatMap((run) => {
        if (run.modality !== 'image') return []
        const url = persistedStudioResultUrl(runToSummary(run))
        return url
          ? [
              {
                run,
                item: {
                  url,
                  alt: run.prompt,
                  caption: run.prompt,
                  assetId: run.asset_id,
                  meta: {
                    model: run.model,
                    prompt: run.prompt,
                    createdAt: run.created_at,
                    mediaType: 'image' as const,
                  },
                },
              },
            ]
          : []
      }),
    [filteredRuns]
  )

  const selectedImages = useMemo(
    () => images.filter((entry) => selectedIds.has(entry.run.id)),
    [images, selectedIds]
  )

  const total = query.data?.pages[0]?.runTotal ?? 0

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasNextPage) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          !isFetchingNextPage
        ) {
          void fetchNextPage()
        }
      },
      { rootMargin: '600px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [fetchNextPage, hasNextPage, isFetchingNextPage])

  const lightboxOpen = lightboxIndex !== null && lightboxIndex >= 0
  useEffect(() => {
    if (!selecting || lightboxOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      setSelecting(false)
      setSelectedIds(new Set())
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selecting, lightboxOpen])

  const reuse = (run: PlaygroundRun) => {
    if (!isCreateTool(run.modality)) return
    setPrefill(run.prompt)
    void navigate({ to: '/studio/$tool', params: { tool: run.modality } })
  }

  const toggleRunSelection = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const exitSelection = () => {
    setSelecting(false)
    setSelectedIds(new Set())
  }

  const downloadSelectedZip = async () => {
    if (selectedImages.length === 0) return
    setDownloadingZip(true)
    try {
      const added = await downloadGeneratedMediaZip(
        selectedImages.map((entry, idx) => ({
          url: entry.item.url,
          filename: `library-image-${entry.run.id || idx + 1}`,
          kind: 'image' as const,
        })),
        `boxai-library-${selectedImages.length}`
      )
      toast.success(t('Saved {{count}} files as ZIP', { count: added }))
    } catch {
      toast.error(t('Download failed'))
    } finally {
      setDownloadingZip(false)
    }
  }

  const sendSelectedToCanvas = () => {
    if (selectedImages.length === 0) return
    sendToCanvas(selectedImages.map((entry) => runToSummary(entry.run)))
  }

  let body: React.ReactNode
  if (!workspace.isAuthenticated) {
    body = (
      <EmptyState
        icon={LogIn}
        title={t('Sign in to see your library')}
        description={t('Everything you generate is saved here.')}
        action={
          <Button onClick={() => workspace.requireAuthentication()}>
            {t('Sign in now')}
          </Button>
        }
      />
    )
  } else if (query.isLoading) {
    body = (
      <div className='grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3'>
        {SKELETON_KEYS.map((key) => (
          <Skeleton key={key} className='aspect-square rounded-2xl' />
        ))}
      </div>
    )
  } else if (runs.length === 0) {
    body = (
      <EmptyState
        icon={FolderOpen}
        title={t('Nothing here yet')}
        description={t(
          'Results you generate in Image, Video and Audio appear here.'
        )}
        action={
          <Button
            onClick={() =>
              navigate({ to: '/studio/$tool', params: { tool: 'image' } })
            }
          >
            {t('Start creating')}
          </Button>
        }
      />
    )
  } else if (filteredRuns.length === 0) {
    body = (
      <EmptyState
        icon={Search}
        title={t('No matching results')}
        description={t('Try a different prompt keyword or clear your search.')}
        action={
          <Button variant='outline' onClick={() => setSearch('')}>
            {t('Clear search')}
          </Button>
        }
      />
    )
  } else {
    body = (
      <>
        <div className='grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3'>
          {filteredRuns.map((run) => (
            <LibraryTile
              key={run.id}
              run={run}
              summary={runToSummary(run)}
              selectable={selecting}
              selected={selectedIds.has(run.id)}
              onToggleSelect={() => toggleRunSelection(run.id)}
              onOpen={() =>
                setLightboxIndex(
                  images.findIndex((image) => image.run.id === run.id)
                )
              }
              onReuse={() => reuse(run)}
            />
          ))}
        </div>
        <div ref={sentinelRef} className='h-px' aria-hidden='true' />
        {isFetchingNextPage && (
          <p className='text-muted-foreground py-4 text-center text-sm'>
            {t('Loading more…')}
          </p>
        )}
      </>
    )
  }

  return (
    <div className='relative min-h-0 flex-1 overflow-y-auto overscroll-contain'>
      <div className='mx-auto w-full max-w-7xl space-y-5 px-3 pt-5 pb-16 sm:px-6'>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div className='space-y-1'>
            <h1 className='text-foreground text-xl font-semibold tracking-tight'>
              {t('Library')}
            </h1>
            <p className='text-muted-foreground text-sm'>
              {workspace.isAuthenticated && total > 0
                ? t('{{count}} results', { count: total })
                : t('Everything you have created')}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            {workspace.isAuthenticated && runs.length > 0 && (
              <div className='relative w-48 sm:w-56'>
                <Search
                  className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
                  aria-hidden='true'
                />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('Search prompt or model…')}
                  aria-label={t('Search prompt or model')}
                  className='h-8 pr-7 pl-8 text-xs'
                />
                {search && (
                  <button
                    type='button'
                    onClick={() => setSearch('')}
                    aria-label={t('Clear search')}
                    className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2'
                  >
                    <X className='size-3.5' />
                  </button>
                )}
              </div>
            )}
            {images.length > 0 && (
              <Button
                size='sm'
                variant={selecting ? 'secondary' : 'outline'}
                onClick={() => {
                  if (selecting) {
                    exitSelection()
                  } else {
                    setSelecting(true)
                  }
                }}
              >
                <CheckSquare className='size-3.5' aria-hidden='true' />
                {selecting ? t('Done') : t('Select')}
              </Button>
            )}
            <Button
              size='sm'
              variant='outline'
              render={<Link to='/studio/canvas' />}
            >
              <LayoutDashboard className='size-3.5' aria-hidden='true' />
              {t('Open Canvas')}
            </Button>
            <SegmentedControl<LibraryFilter>
              aria-label={t('Filter by type')}
              value={filter}
              onValueChange={(next) => {
                setFilter(next)
                setSelectedIds(new Set())
              }}
              options={[
                { value: 'all', label: t('All') },
                { value: 'image', label: t('Image') },
                { value: 'video', label: t('Video') },
                { value: 'audio', label: t('Audio') },
              ]}
              fullWidth
              className='sm:w-auto'
            />
          </div>
        </div>
        {body}
      </div>

      {selecting && (
        <div
          role='toolbar'
          aria-label={t('Selection actions')}
          className='bg-surface-overlay border-border/70 shadow-lifted z-sticky sticky bottom-4 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-1.5 rounded-2xl border px-3 py-1.5 backdrop-blur-md'
        >
          <span
            className='text-foreground px-1 text-xs font-medium tabular-nums'
            aria-live='polite'
          >
            {t('{{count}} selected', { count: selectedImages.length })}
          </span>
          <Button
            size='xs'
            variant='ghost'
            className='text-muted-foreground'
            onClick={() => {
              if (
                selectedImages.length > 0 &&
                selectedImages.length >= images.length
              ) {
                setSelectedIds(new Set())
              } else {
                setSelectedIds(new Set(images.map((entry) => entry.run.id)))
              }
            }}
          >
            {selectedImages.length > 0 && selectedImages.length >= images.length
              ? t('Clear selection')
              : t('Select all')}
          </Button>
          <span className='bg-border mx-0.5 h-4 w-px' aria-hidden='true' />
          <Button
            size='xs'
            variant='ghost'
            disabled={selectedImages.length === 0 || downloadingZip}
            onClick={() => void downloadSelectedZip()}
          >
            {downloadingZip ? (
              <Loader2 className='animate-spin' aria-hidden='true' />
            ) : (
              <FolderDown aria-hidden='true' />
            )}
            {t('Download ZIP')}
          </Button>
          <Button
            size='xs'
            variant='default'
            disabled={selectedImages.length === 0 || sendingToCanvas}
            onClick={sendSelectedToCanvas}
          >
            {sendingToCanvas ? (
              <Loader2 className='animate-spin' aria-hidden='true' />
            ) : (
              <LayoutDashboard aria-hidden='true' />
            )}
            {t('Send to canvas')}
          </Button>
          <Button
            size='icon-xs'
            variant='ghost'
            className='text-muted-foreground'
            aria-label={t('Exit selection')}
            onClick={exitSelection}
          >
            <X aria-hidden='true' />
          </Button>
        </div>
      )}

      <MediaLightbox
        open={lightboxOpen}
        onOpenChange={(open) => {
          if (!open) setLightboxIndex(null)
        }}
        items={images.map((image) => image.item)}
        index={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        actions={(_item, idx) => {
          const entry = images[idx]
          if (!entry) return null
          return (
            <Button
              size='sm'
              variant='ghost'
              className='rounded-full text-white hover:bg-white/15 hover:text-white'
              onClick={() => {
                setLightboxIndex(null)
                reuse(entry.run)
              }}
            >
              <Repeat2 className='size-4' />
              {t('Reuse prompt')}
            </Button>
          )
        }}
      />
    </div>
  )
}
