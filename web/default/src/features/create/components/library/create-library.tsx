import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import {
  CheckSquare,
  Columns3,
  Filter,
  FolderDown,
  FolderOpen,
  Heart,
  LayoutDashboard,
  LayoutGrid,
  Loader2,
  LogIn,
  Repeat2,
  Search,
  Trash2,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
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
import { ratioFromSize } from '@/features/playground/lib/studio/studio-feed'
import { persistedStudioResultUrl } from '@/features/playground/lib/studio/studio-selection'
import { useDebounce } from '@/hooks/use-debounce'
import { cn } from '@/lib/utils'
import { useCreateStore } from '@/stores/create-store'
import { usePlaygroundStore } from '@/stores/playground-store'

import { isCreateTool, type CreateTool } from '../../constants'
import { useStudioShell } from '../../context/studio-shell-context'
import { useCreateWorkspace } from '../../context/workspace-context'
import { useSendToCanvas } from '../../hooks/use-send-to-canvas'
import { isStudioKeyClaimed } from '../../hooks/use-studio-shortcuts'
import {
  applyRunParamsToSettings,
  parseRunParams,
  parseRunTags,
  runToSummary,
} from '../../lib/runs'
import { parseTranscript } from '../../lib/transcript'
import { StickyAudioBar } from '../feed/sticky-audio-bar'
import {
  StudioCompareDialog,
  type CompareMediaItem,
} from '../feed/studio-compare-dialog'
import { LibraryTile, type LibraryTileAction } from './library-tile'
import {
  StudioInspectorPanel,
  type InspectableRun,
} from './studio-inspector-panel'

type LibraryFilter = 'all' | CreateTool

const PAGE_SIZE = 30
/** Masonry columns are at least this wide, from two up to five columns. */
const MASONRY_MIN_COLUMN_PX = 220
const MASONRY_GAP_PX = 12
/** Prompt and meta footer height, as a fraction of the column width. */
const MASONRY_FOOTER_SHARE = 0.22
/** Deleting waits this long so the toast's Undo can still cancel it. */
const DELETE_UNDO_MS = 5_000

type LibraryPage = Awaited<ReturnType<typeof listPlaygroundRuns>>

/**
 * Width / height a result renders at, from the size or aspect ratio it was
 * requested with. Masonry uses it to place tiles before media loads.
 */
function libraryRunAspect(run: PlaygroundRun): number | undefined {
  if (run.modality === 'audio') return undefined
  const params = parseRunParams(run.params_json)
  const fromParams =
    ratioFromSize(String(params?.aspectRatio ?? '')) ??
    ratioFromSize(String(params?.size ?? ''))
  if (fromParams) return fromParams
  return run.modality === 'video' ? 16 / 9 : undefined
}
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
 * projects. Supports natural-aspect Masonry or uniform Grid views, search,
 * favorites, folder/tag filters, non-blocking Inspector, comparison, and Canvas export.
 */
export function CreateLibrary() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const shell = useStudioShell()
  const workspace = useCreateWorkspace()
  const libraryLayout = useCreateStore((state) => state.libraryLayout)
  const setLibraryLayout = useCreateStore((state) => state.setLibraryLayout)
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
  const [inspectId, setInspectId] = useState<number | null>(null)
  // Deleted results stay hidden while their Undo window is open.
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(() => new Set())
  const deleteTimersRef = useRef(new Map<number, number>())
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false)
  const [gridWidth, setGridWidth] = useState(0)
  const [compareItems, setCompareItems] = useState<
    [CompareMediaItem, CompareMediaItem] | null
  >(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  const libraryQueryKey = [
    'playground',
    'runs',
    'library',
    filter,
    debouncedSearch.trim(),
    favoriteOnly,
    debouncedFolder.trim(),
    debouncedTag.trim(),
  ]
  const query = useInfiniteQuery({
    queryKey: libraryQueryKey,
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
      (query.data?.pages.flatMap((page) => page.items) ?? []).filter(
        (run) => isCreateTool(run.modality) && !hiddenIds.has(run.id)
      ),
    [query.data, hiddenIds]
  )
  const inspectRun = runs.find((run) => run.id === inspectId) ?? null

  const patchLibraryRun = (id: number, patch: Partial<PlaygroundRun>) => {
    queryClient.setQueryData<InfiniteData<LibraryPage>>(
      libraryQueryKey,
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((run) =>
              run.id === id ? { ...run, ...patch } : run
            ),
          })),
        }
    )
  }

  // The heart flips at once; a failed save flips it back.
  const favoriteMutation = useMutation({
    mutationFn: (input: { id: number; favorite: boolean }) =>
      updatePlaygroundRun(input.id, { favorite: input.favorite }),
    onMutate: (input) => {
      patchLibraryRun(input.id, { favorite: input.favorite })
    },
    onError: (err: Error, input) => {
      patchLibraryRun(input.id, { favorite: !input.favorite })
      toast.error(err.message || t('Update failed'))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
    },
  })

  const unhide = (id: number) =>
    setHiddenIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })

  const deleteMutation = useMutation({
    mutationFn: deletePlaygroundRun,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
    },
    onError: (err: Error, id) => {
      unhide(id)
      toast.error(err.message || t('Delete failed'))
    },
  })

  const deleteWithUndo = (run: PlaygroundRun) => {
    setHiddenIds((prev) => new Set(prev).add(run.id))
    if (inspectId === run.id) setInspectId(null)
    const timers = deleteTimersRef.current
    timers.set(
      run.id,
      window.setTimeout(() => {
        timers.delete(run.id)
        deleteMutation.mutate(run.id)
      }, DELETE_UNDO_MS)
    )
    toast(t('Deleted'), {
      duration: DELETE_UNDO_MS,
      action: {
        label: t('Undo'),
        onClick: () => {
          window.clearTimeout(timers.get(run.id))
          timers.delete(run.id)
          unhide(run.id)
        },
      },
    })
  }

  // Leaving the library finishes deletes whose Undo window is still open.
  useEffect(() => {
    const timers = deleteTimersRef.current
    return () => {
      for (const [id, timer] of timers) {
        window.clearTimeout(timer)
        void deletePlaygroundRun(id).catch(() => undefined)
      }
      timers.clear()
    }
  }, [])

  const batchDeleteMutation = useMutation({
    mutationFn: batchDeletePlaygroundRuns,
    onSuccess: (res) => {
      setConfirmBatchDelete(false)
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
      if (event.key !== 'Escape' || isStudioKeyClaimed(event)) return
      event.preventDefault()
      setSelecting(false)
      setSelectedIds(new Set())
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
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

  const extraFilterCount =
    (folderFilter.trim() ? 1 : 0) + (tagFilter.trim() ? 1 : 0)
  const hasActiveFilters = Boolean(
    search.trim() || favoriteOnly || extraFilterCount > 0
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

  const isMasonry = libraryLayout === 'masonry'

  // React 19 ref cleanup: observe the masonry container while it is mounted.
  const observeGridWidth = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) =>
      setGridWidth(entry.contentRect.width)
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const columnCount = Math.min(
    5,
    Math.max(
      2,
      Math.floor(
        (gridWidth + MASONRY_GAP_PX) / (MASONRY_MIN_COLUMN_PX + MASONRY_GAP_PX)
      )
    )
  )
  // Each result goes to the currently shortest column, in feed order. Reading
  // across the top stays newest-first, and appending a page never moves the
  // tiles already placed.
  const masonryColumns = useMemo(() => {
    const columns = Array.from({ length: columnCount }, () => ({
      height: 0,
      runs: [] as PlaygroundRun[],
    }))
    for (const run of runs) {
      const shortest = columns.reduce((best, column) =>
        column.height < best.height ? column : best
      )
      shortest.runs.push(run)
      const aspect = libraryRunAspect(run) ?? (run.modality === 'audio' ? 2 : 1)
      shortest.height += 1 / aspect + MASONRY_FOOTER_SHARE
    }
    return columns.map((column) => column.runs)
  }, [runs, columnCount])

  const tileActionRef = useRef<
    (action: LibraryTileAction, run: PlaygroundRun) => void
  >(() => undefined)
  useEffect(() => {
    tileActionRef.current = (action, run) => {
      if (action === 'open') {
        setLightboxIndex(images.findIndex((image) => image.run.id === run.id))
      } else if (action === 'select') {
        toggleRunSelection(run.id)
      } else if (action === 'reuse') {
        reuse(run)
      } else if (action === 'inspect') {
        setInspectId(run.id)
      } else if (action === 'favorite') {
        favoriteMutation.mutate({ id: run.id, favorite: !run.favorite })
      } else if (action === 'delete') {
        deleteWithUndo(run)
      } else if (action === 'pin-audio') {
        const src = persistedStudioResultUrl(runToSummary(run))
        if (src && !parseTranscript(run.prompt)) {
          shell?.playAudioTrack({
            src,
            title: run.prompt || t('Audio clip'),
            model: run.model,
            runId: run.id,
          })
        }
      }
    }
  })
  const onTileAction = useCallback(
    (action: LibraryTileAction, run: PlaygroundRun) =>
      tileActionRef.current(action, run),
    []
  )
  const renderTile = (run: PlaygroundRun) => (
    <LibraryTile
      key={run.id}
      run={run}
      masonry={isMasonry}
      aspectRatio={libraryRunAspect(run)}
      selectable={selecting}
      selected={selectedIds.has(run.id)}
      onAction={onTileAction}
    />
  )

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
        {isMasonry ? (
          <div
            ref={observeGridWidth}
            className='flex items-start'
            style={{ gap: MASONRY_GAP_PX }}
          >
            {masonryColumns.map((column, index) => (
              <div
                // Columns are positional; their tiles carry stable keys.
                // eslint-disable-next-line react/no-array-index-key
                key={index}
                className='flex min-w-0 flex-1 flex-col'
                style={{ gap: MASONRY_GAP_PX }}
              >
                {column.map(renderTile)}
              </div>
            ))}
          </div>
        ) : (
          <div className='grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3'>
            {runs.map(renderTile)}
          </div>
        )}
        <div ref={sentinelRef} className='h-px' aria-hidden='true' />
        {isFetchingNextPage && (
          <p className='text-muted-foreground py-4 text-center text-sm'>
            {t('Loading more…')}
          </p>
        )}
      </>
    )
  }

  const inspectIndex = inspectRun
    ? runs.findIndex((item) => item.id === inspectRun.id)
    : -1
  const inspectableRun = useMemo(
    () => (inspectRun ? toInspectableRun(inspectRun) : null),
    [inspectRun]
  )

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <header className='border-border/55 bg-background/85 supports-backdrop-filter:bg-background/72 z-sticky sticky top-0 shrink-0 border-b px-3 py-2.5 backdrop-blur-xl sm:px-5'>
        <div className='mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2.5'>
          <div className='flex flex-wrap items-center gap-2.5'>
            <div className='flex items-baseline gap-2'>
              <h1 className='text-foreground text-base font-semibold tracking-tight'>
                {t('Library')}
              </h1>
              {workspace.isAuthenticated && total > 0 && (
                <span className='text-muted-foreground text-2xs tabular-nums'>
                  {t('{{count}} results', { count: total })}
                </span>
              )}
            </div>
            <SegmentedControl<LibraryFilter>
              size='sm'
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
            />
          </div>

          <div className='flex flex-wrap items-center gap-1.5'>
            {workspace.isAuthenticated && (
              <>
                <div className='relative w-44 sm:w-64'>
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

                <Button
                  size='sm'
                  variant={favoriteOnly ? 'secondary' : 'outline'}
                  className='h-8 gap-1.5 px-2.5 text-xs'
                  aria-pressed={favoriteOnly}
                  onClick={() => setFavoriteOnly((prev) => !prev)}
                >
                  <Heart
                    weight={favoriteOnly ? 'fill' : 'regular'}
                    className={cn(
                      'size-3.5',
                      favoriteOnly && 'text-destructive'
                    )}
                    aria-hidden='true'
                  />
                  <span className='hidden sm:inline'>{t('Favorites')}</span>
                </Button>

                <Popover>
                  <PopoverTrigger
                    render={
                      <Button
                        size='sm'
                        variant={extraFilterCount > 0 ? 'secondary' : 'outline'}
                        className='h-8 gap-1.5 px-2.5 text-xs'
                      />
                    }
                  >
                    <Filter className='size-3.5' aria-hidden='true' />
                    <span className='hidden md:inline'>{t('Filters')}</span>
                    {extraFilterCount > 0 && (
                      <span className='bg-primary text-primary-foreground text-4xs rounded-full px-1.5 py-px font-semibold tabular-nums'>
                        {extraFilterCount}
                      </span>
                    )}
                  </PopoverTrigger>
                  <PopoverContent
                    align='end'
                    sideOffset={8}
                    className='w-64 space-y-3 p-3.5'
                  >
                    <PopoverHeader>
                      <PopoverTitle className='text-xs font-semibold'>
                        {t('Filter library')}
                      </PopoverTitle>
                    </PopoverHeader>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='library-folder-filter'
                        className='text-2xs'
                      >
                        {t('Folder')}
                      </Label>
                      <Input
                        id='library-folder-filter'
                        value={folderFilter}
                        onChange={(event) =>
                          setFolderFilter(event.target.value)
                        }
                        placeholder={t('Folder…')}
                        className='h-8 text-xs'
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='library-tag-filter' className='text-2xs'>
                        {t('Tags')}
                      </Label>
                      <Input
                        id='library-tag-filter'
                        value={tagFilter}
                        onChange={(event) => setTagFilter(event.target.value)}
                        placeholder={t('Tag…')}
                        className='h-8 text-xs'
                      />
                    </div>
                    {hasActiveFilters && (
                      <Button
                        type='button'
                        size='xs'
                        variant='ghost'
                        className='w-full text-xs'
                        onClick={clearFilters}
                      >
                        {t('Clear filters')}
                      </Button>
                    )}
                  </PopoverContent>
                </Popover>
              </>
            )}

            <div
              className='bg-muted/60 flex items-center rounded-lg p-0.5'
              role='radiogroup'
              aria-label={t('Library layout')}
            >
              <button
                type='button'
                role='radio'
                aria-checked={isMasonry}
                aria-label={t('Masonry layout')}
                title={t('Masonry layout')}
                onClick={() => setLibraryLayout('masonry')}
                className={cn(
                  'focus-visible:ring-ring transition-ui duration-control flex size-7 items-center justify-center rounded-md outline-none focus-visible:ring-2',
                  isMasonry
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Columns3 className='size-3.5' aria-hidden='true' />
              </button>
              <button
                type='button'
                role='radio'
                aria-checked={!isMasonry}
                aria-label={t('Grid layout')}
                title={t('Grid layout')}
                onClick={() => setLibraryLayout('grid')}
                className={cn(
                  'focus-visible:ring-ring transition-ui duration-control flex size-7 items-center justify-center rounded-md outline-none focus-visible:ring-2',
                  !isMasonry
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <LayoutGrid className='size-3.5' aria-hidden='true' />
              </button>
            </div>

            {runs.length > 0 && (
              <Button
                size='sm'
                variant={selecting ? 'secondary' : 'outline'}
                className='h-8 gap-1.5 px-2.5 text-xs'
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
              className='h-8 gap-1.5 px-2.5 text-xs'
              render={<Link to='/studio/canvas' />}
            >
              <LayoutDashboard className='size-3.5' aria-hidden='true' />
              <span className='hidden sm:inline'>{t('Open Canvas')}</span>
            </Button>
          </div>
        </div>
      </header>

      <div className='relative flex min-h-0 flex-1 overflow-hidden'>
        <div className='studio-stage relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain'>
          <div className='mx-auto w-full max-w-7xl px-3 pt-4 pb-24 sm:px-5'>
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
                onClick={() => setConfirmBatchDelete(true)}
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

          {!selecting && (
            <div className='z-sticky pointer-events-none sticky bottom-3 px-3 sm:px-5'>
              <StickyAudioBar />
            </div>
          )}
        </div>

        <StudioInspectorPanel
          run={inspectableRun}
          canEditCloud
          hasPrev={inspectIndex > 0}
          hasNext={inspectIndex >= 0 && inspectIndex < runs.length - 1}
          onPrev={() => {
            if (inspectIndex <= 0) return
            const prev = runs[inspectIndex - 1]
            if (prev) setInspectId(prev.id)
          }}
          onNext={() => {
            if (inspectIndex < 0 || inspectIndex >= runs.length - 1) return
            const next = runs[inspectIndex + 1]
            if (next) setInspectId(next.id)
          }}
          onClose={() => setInspectId(null)}
          onOpenLightbox={
            inspectRun?.modality === 'image'
              ? () => {
                  const idx = images.findIndex(
                    (image) => image.run.id === inspectRun.id
                  )
                  if (idx >= 0) setLightboxIndex(idx)
                }
              : undefined
          }
          onReuse={() => {
            if (inspectRun) reuse(inspectRun)
          }}
          onSendToCanvas={
            inspectableRun?.resultUrl && inspectRun
              ? () => sendToCanvas([runToSummary(inspectRun)])
              : undefined
          }
          onUpdated={(updated) => patchLibraryRun(updated.id, updated)}
        />
      </div>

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

      <ConfirmDialog
        open={confirmBatchDelete}
        onOpenChange={setConfirmBatchDelete}
        destructive
        title={t('Delete {{count}} results?', { count: selectedRuns.length })}
        desc={t('They are removed from your library and cannot be restored.')}
        confirmText={t('Delete')}
        isLoading={batchDeleteMutation.isPending}
        handleConfirm={() =>
          batchDeleteMutation.mutate(selectedRuns.map((run) => run.id))
        }
      />

      <StudioCompareDialog
        open={compareItems != null}
        onOpenChange={(open) => {
          if (!open) setCompareItems(null)
        }}
        items={compareItems}
      />
    </div>
  )
}
