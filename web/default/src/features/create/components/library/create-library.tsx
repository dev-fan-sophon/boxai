import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import {
  CheckSquare,
  Columns3,
  FolderDown,
  FolderOpen,
  Heart,
  LayoutDashboard,
  Loader2,
  LogIn,
  Repeat2,
  Search,
  Trash2,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import {
  batchDeletePlaygroundRuns,
  deletePlaygroundRun,
  listPlaygroundRuns,
  updatePlaygroundRun,
  type PlaygroundRun,
} from '@/features/playground/api'
import { MediaLightbox } from '@/features/playground/components/media/media-lightbox'
import { downloadGeneratedMediaZip } from '@/features/playground/lib/download-generated-media'
import { persistedStudioResultUrl } from '@/features/playground/lib/studio/studio-selection'
import { useDebounce } from '@/hooks/use-debounce'
import { cn } from '@/lib/utils'
import { usePlaygroundStore } from '@/stores/playground-store'

import { isCreateTool, type CreateTool } from '../../constants'
import { useCreateWorkspace } from '../../context/workspace-context'
import { useSendToCanvas } from '../../hooks/use-send-to-canvas'
import {
  applyRunParamsToSettings,
  parseRunParams,
  parseRunTags,
  runToSummary,
} from '../../lib/runs'
import {
  StudioCompareDialog,
  type CompareMediaItem,
} from '../feed/studio-compare-dialog'
import { LibraryTile } from './library-tile'
import { RunInspectorDialog, type InspectableRun } from './run-inspector-dialog'

type LibraryFilter = 'all' | CreateTool

const PAGE_SIZE = 30
const SKELETON_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] as const

function toInspectableRun(run: PlaygroundRun): InspectableRun | null {
  if (!isCreateTool(run.modality)) return null
  const summary = runToSummary(run)
  return {
    id: run.id,
    modality: run.modality,
    model: run.model,
    prompt: run.prompt,
    resultUrl: persistedStudioResultUrl(summary) ?? undefined,
    assetId: run.asset_id,
    taskId: run.task_id,
    quota: run.quota,
    paramsJson: run.params_json,
    favorite: run.favorite,
    tags: parseRunTags(run.tags),
    folder: run.folder,
    createdAt: run.created_at ? run.created_at * 1000 : undefined,
  }
}

/**
 * Every result the user generated in the studio, newest first, across
 * projects. Supports search, favorites, folder/tag filters, recipe inspection,
 * side-by-side comparison, batch delete, and prompt + setting reuse.
 */
export function CreateLibrary() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const workspace = useCreateWorkspace()
  const setPrefill = usePlaygroundStore((state) => state.setPrefill)
  const setStudioSettings = usePlaygroundStore(
    (state) => state.setStudioSettings
  )
  const { sendToCanvas, sending: sendingToCanvas } = useSendToCanvas()
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 300)
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [folderFilter, setFolderFilter] = useState('')
  const debouncedFolder = useDebounce(folderFilter, 300)
  const [tagFilter, setTagFilter] = useState('')
  const debouncedTag = useDebounce(tagFilter, 300)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [downloadingZip, setDownloadingZip] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [inspectRun, setInspectRun] = useState<PlaygroundRun | null>(null)
  const [compareItems, setCompareItems] = useState<
    [CompareMediaItem, CompareMediaItem] | null
  >(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  const query = useInfiniteQuery({
    queryKey: [
      'playground',
      'runs',
      'library',
      filter,
      debouncedSearch.trim(),
      favoriteOnly,
      debouncedFolder.trim(),
      debouncedTag.trim(),
    ],
    queryFn: ({ pageParam }) =>
      listPlaygroundRuns({
        modality: filter === 'all' ? undefined : filter,
        q: debouncedSearch.trim() || undefined,
        favorite: favoriteOnly ? 1 : undefined,
        folder: debouncedFolder.trim() || undefined,
        tag: debouncedTag.trim() || undefined,
        p: pageParam,
        page_size: PAGE_SIZE,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) =>
      pages.length * PAGE_SIZE < lastPage.total ? pages.length + 1 : undefined,
    enabled: workspace.isAuthenticated,
  })

  const runs = useMemo(
    () =>
      (query.data?.pages.flatMap((page) => page.items) ?? []).filter((run) =>
        isCreateTool(run.modality)
      ),
    [query.data]
  )

  const favoriteMutation = useMutation({
    mutationFn: (input: { id: number; favorite: boolean }) =>
      updatePlaygroundRun(input.id, { favorite: input.favorite }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Update failed'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deletePlaygroundRun,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
      toast.success(t('Deleted'))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Delete failed'))
    },
  })

  const batchDeleteMutation = useMutation({
    mutationFn: batchDeletePlaygroundRuns,
    onSuccess: (res) => {
      setSelecting(false)
      setSelectedIds(new Set())
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
      toast.success(t('Deleted {{count}} items', { count: res.deleted }))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Delete failed'))
    },
  })

  const images = useMemo(
    () =>
      runs.flatMap((run) => {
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
    [runs]
  )

  const selectedRuns = useMemo(
    () => runs.filter((run) => selectedIds.has(run.id)),
    [runs, selectedIds]
  )

  const selectedImages = useMemo(
    () => images.filter((entry) => selectedIds.has(entry.run.id)),
    [images, selectedIds]
  )

  const total = query.data?.pages[0]?.total ?? 0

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
    const modality = run.modality
    const params = parseRunParams(run.params_json)
    if (params) {
      setStudioSettings((prev) =>
        applyRunParamsToSettings(modality, params, prev)
      )
    }
    setPrefill(run.prompt)
    void navigate({ to: '/studio/$tool', params: { tool: modality } })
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

  const hasActiveFilters = Boolean(
    search.trim() || favoriteOnly || folderFilter.trim() || tagFilter.trim()
  )

  const clearFilters = () => {
    setSearch('')
    setFavoriteOnly(false)
    setFolderFilter('')
    setTagFilter('')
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

  const openCompare = () => {
    if (selectedImages.length !== 2) return
    const [first, second] = selectedImages
    setCompareItems([
      {
        url: first.item.url,
        prompt: first.run.prompt,
        model: first.run.model,
      },
      {
        url: second.item.url,
        prompt: second.run.prompt,
        model: second.run.model,
      },
    ])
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
  } else if (runs.length === 0 && hasActiveFilters) {
    body = (
      <EmptyState
        icon={Search}
        title={t('No matching results')}
        description={t('Try changing your filters or clearing your search.')}
        action={
          <Button variant='outline' onClick={clearFilters}>
            {t('Clear filters')}
          </Button>
        }
      />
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
  } else {
    body = (
      <>
        <div className='grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3'>
          {runs.map((run) => (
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
              onInspect={() => setInspectRun(run)}
              onToggleFavorite={() =>
                favoriteMutation.mutate({
                  id: run.id,
                  favorite: !run.favorite,
                })
              }
              onDelete={() => deleteMutation.mutate(run.id)}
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
            {workspace.isAuthenticated && (
              <>
                <div className='relative w-44 sm:w-52'>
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
                <Input
                  value={folderFilter}
                  onChange={(event) => setFolderFilter(event.target.value)}
                  placeholder={t('Folder…')}
                  aria-label={t('Filter by folder')}
                  className='h-8 w-28 text-xs'
                />
                <Input
                  value={tagFilter}
                  onChange={(event) => setTagFilter(event.target.value)}
                  placeholder={t('Tag…')}
                  aria-label={t('Filter by tag')}
                  className='h-8 w-24 text-xs'
                />
                <Button
                  size='sm'
                  variant={favoriteOnly ? 'secondary' : 'outline'}
                  aria-pressed={favoriteOnly}
                  onClick={() => setFavoriteOnly((prev) => !prev)}
                >
                  <Heart
                    className={cn(
                      'size-3.5',
                      favoriteOnly && 'fill-destructive text-destructive'
                    )}
                    aria-hidden='true'
                  />
                  {t('Favorites')}
                </Button>
              </>
            )}
            {runs.length > 0 && (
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
            {t('{{count}} selected', { count: selectedRuns.length })}
          </span>
          <Button
            size='xs'
            variant='ghost'
            className='text-muted-foreground'
            onClick={() => {
              if (
                selectedRuns.length > 0 &&
                selectedRuns.length >= runs.length
              ) {
                setSelectedIds(new Set())
              } else {
                setSelectedIds(new Set(runs.map((run) => run.id)))
              }
            }}
          >
            {selectedRuns.length > 0 && selectedRuns.length >= runs.length
              ? t('Clear selection')
              : t('Select all')}
          </Button>
          <span className='bg-border mx-0.5 h-4 w-px' aria-hidden='true' />
          <Button
            size='xs'
            variant='ghost'
            disabled={selectedImages.length !== 2}
            onClick={openCompare}
          >
            <Columns3 aria-hidden='true' />
            {t('Compare')}
          </Button>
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
            size='xs'
            variant='ghost'
            className='text-destructive hover:text-destructive'
            disabled={
              selectedRuns.length === 0 || batchDeleteMutation.isPending
            }
            onClick={() =>
              batchDeleteMutation.mutate(selectedRuns.map((run) => run.id))
            }
          >
            {batchDeleteMutation.isPending ? (
              <Loader2 className='animate-spin' aria-hidden='true' />
            ) : (
              <Trash2 aria-hidden='true' />
            )}
            {t('Delete')}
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

      <StudioCompareDialog
        open={compareItems != null}
        onOpenChange={(open) => {
          if (!open) setCompareItems(null)
        }}
        items={compareItems}
      />

      <RunInspectorDialog
        open={inspectRun != null}
        onOpenChange={(open) => {
          if (!open) setInspectRun(null)
        }}
        run={inspectRun ? toInspectableRun(inspectRun) : null}
        canEditCloud
        onReuse={() => {
          if (inspectRun) reuse(inspectRun)
        }}
        onUpdated={(updated) => setInspectRun(updated)}
      />
    </div>
  )
}
