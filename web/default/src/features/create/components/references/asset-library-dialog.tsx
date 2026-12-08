import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import {
  Heart,
  Loader2,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  deletePlaygroundAsset,
  listPlaygroundAssets,
  updatePlaygroundAsset,
  uploadPlaygroundAsset,
  type PlaygroundAsset,
} from '@/features/playground/api'
import { useDebounce } from '@/hooks/use-debounce'
import { cn } from '@/lib/utils'

import { probeMediaMetadata } from '../../lib/media'
import { formatClock } from '../../lib/transcript'

type AssetLibraryDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind?: string
  onSelect: (asset: PlaygroundAsset) => void
}

const ASSET_CATEGORIES = [
  'character',
  'style',
  'scene',
  'object',
  'voice',
  'audio',
  'general',
] as const

function categoryLabel(category: string, t: (key: string) => string): string {
  switch (category) {
    case 'character':
      return t('Character')
    case 'style':
      return t('Style')
    case 'scene':
      return t('Scene')
    case 'object':
      return t('Object')
    case 'voice':
      return t('Voice')
    case 'audio':
      return t('Audio')
    case 'general':
      return t('General')
    default:
      return category
  }
}

function acceptForKind(kind?: string): string {
  if (kind === 'video') return 'video/*'
  if (kind === 'audio') return 'audio/*'
  return 'image/*'
}

export function AssetLibraryDialog(props: AssetLibraryDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 300)
  const [category, setCategory] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editCategory, setEditCategory] = useState('')
  const [editTags, setEditTags] = useState('')

  const query = useQuery({
    queryKey: [
      'playground',
      'assets',
      props.kind ?? 'all',
      'library',
      category,
      favoriteOnly,
      debouncedSearch.trim(),
    ],
    queryFn: () =>
      listPlaygroundAssets({
        kind: props.kind,
        source: 'library',
        category: category || undefined,
        favorite: favoriteOnly ? 1 : undefined,
        q: debouncedSearch.trim() || undefined,
        page_size: 40,
      }),
    enabled: props.open,
  })

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const meta = await probeMediaMetadata(file, props.kind)
        await uploadPlaygroundAsset(file, props.kind, 'library', {
          ...meta,
          ...(category ? { category } : {}),
        })
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['playground', 'assets'],
      })
      toast.success(t('Asset uploaded'))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Upload failed'))
    },
  })

  const updateMutation = useMutation({
    mutationFn: (input: {
      id: number
      patch: Parameters<typeof updatePlaygroundAsset>[1]
    }) => updatePlaygroundAsset(input.id, input.patch),
    onSuccess: () => {
      setEditingId(null)
      void queryClient.invalidateQueries({
        queryKey: ['playground', 'assets'],
      })
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Update failed'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deletePlaygroundAsset,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['playground', 'assets'],
      })
    },
  })

  const startEditing = (asset: PlaygroundAsset) => {
    if (editingId === asset.id) {
      setEditingId(null)
      return
    }
    setEditingId(asset.id)
    setEditName(asset.name)
    setEditCategory(asset.category ?? '')
    setEditTags((asset.tags ?? []).join(', '))
  }

  const saveEdit = (id: number) => {
    const trimmed = editName.trim()
    if (!trimmed) {
      toast.error(t('Name cannot be empty'))
      return
    }
    const tags = editTags
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    updateMutation.mutate({
      id,
      patch: {
        name: trimmed,
        category: editCategory,
        tags,
      },
    })
  }

  const items = query.data?.items ?? []

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Asset library')}
      description={t(
        'Pick a previously uploaded reference or upload a new file.'
      )}
      contentClassName='sm:max-w-xl border-border bg-popover text-foreground'
      footer={
        <Button variant='outline' onClick={() => props.onOpenChange(false)}>
          {t('Close')}
        </Button>
      }
    >
      <div className='space-y-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            size='sm'
            className='bg-primary text-primary-foreground hover:bg-primary/90'
            disabled={uploadMutation.isPending}
            onClick={() => inputRef.current?.click()}
          >
            {uploadMutation.isPending ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Upload className='size-3.5' />
            )}
            {t('Upload')}
          </Button>
          <div className='relative min-w-0 flex-1'>
            <Search
              className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
              aria-hidden='true'
            />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search assets…')}
              aria-label={t('Search assets')}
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
            type='button'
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
          <input
            ref={inputRef}
            type='file'
            accept={acceptForKind(props.kind)}
            multiple
            className='sr-only'
            onChange={(event) => {
              const files = [...(event.target.files ?? [])]
              if (files.length > 0) uploadMutation.mutate(files)
              event.target.value = ''
            }}
          />
        </div>

        <div className='flex flex-wrap gap-1'>
          <Button
            type='button'
            size='xs'
            variant={category === '' ? 'secondary' : 'ghost'}
            onClick={() => setCategory('')}
          >
            {t('All')}
          </Button>
          {ASSET_CATEGORIES.map((item) => (
            <Button
              key={item}
              type='button'
              size='xs'
              variant={category === item ? 'secondary' : 'ghost'}
              onClick={() => setCategory(item)}
            >
              {categoryLabel(item, t)}
            </Button>
          ))}
        </div>

        {query.isLoading && (
          <p className='text-muted-foreground flex items-center gap-2 text-sm'>
            <Loader2 className='size-3.5 animate-spin' />
            {t('Loading…')}
          </p>
        )}

        {!query.isLoading && items.length === 0 && (
          <p className='text-muted-foreground py-6 text-center text-sm'>
            {t('No assets match the current filter.')}
          </p>
        )}

        <ul className='max-h-72 space-y-1.5 overflow-y-auto'>
          {items.map((asset) => {
            const isEditing = editingId === asset.id
            const metaParts = [
              `${(asset.size / 1024).toFixed(0)} KB`,
              asset.width && asset.height
                ? `${asset.width}×${asset.height}`
                : '',
              asset.duration && asset.duration > 0
                ? formatClock(asset.duration)
                : '',
            ].filter(Boolean)
            return (
              <li
                key={asset.id}
                className='border-border bg-muted/40 space-y-2 rounded-lg border p-2'
              >
                <div className='flex items-center gap-2'>
                  <button
                    type='button'
                    className='focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2'
                    onClick={() => {
                      props.onSelect(asset)
                      props.onOpenChange(false)
                    }}
                  >
                    {asset.kind === 'image' && asset.url ? (
                      <img
                        src={asset.url}
                        alt=''
                        className='size-10 shrink-0 rounded object-cover'
                      />
                    ) : (
                      <span className='bg-muted/50 text-muted-foreground text-3xs flex size-10 shrink-0 items-center justify-center rounded uppercase'>
                        {asset.kind}
                      </span>
                    )}
                    <span className='min-w-0 flex-1'>
                      <span className='text-foreground block truncate text-sm'>
                        {asset.name || `#${asset.id}`}
                      </span>
                      <span className='text-muted-foreground text-2xs flex flex-wrap items-center gap-1.5'>
                        <span>{metaParts.join(' · ')}</span>
                        {asset.category && (
                          <span className='bg-background text-foreground/80 rounded px-1 py-0.5 text-3xs'>
                            {categoryLabel(asset.category, t)}
                          </span>
                        )}
                        {(asset.tags ?? []).slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className='bg-primary/10 text-primary rounded px-1 py-0.5 text-3xs'
                          >
                            {tag}
                          </span>
                        ))}
                      </span>
                    </span>
                  </button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='size-8 shrink-0'
                    aria-label={
                      asset.favorite ? t('Remove favorite') : t('Favorite')
                    }
                    onClick={() =>
                      updateMutation.mutate({
                        id: asset.id,
                        patch: { favorite: !asset.favorite },
                      })
                    }
                  >
                    <Heart
                      className={cn(
                        'size-3.5',
                        asset.favorite && 'fill-destructive text-destructive'
                      )}
                    />
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='text-muted-foreground hover:text-foreground size-8 shrink-0'
                    aria-label={t('Edit details')}
                    onClick={() => startEditing(asset)}
                  >
                    <Pencil className='size-3.5' />
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='text-muted-foreground hover:text-destructive size-8 shrink-0'
                    aria-label={t('Delete')}
                    onClick={() => deleteMutation.mutate(asset.id)}
                  >
                    <Trash2 className='size-3.5' />
                  </Button>
                </div>

                {isEditing && (
                  <div className='border-border/60 grid gap-2 border-t pt-2 sm:grid-cols-3'>
                    <Input
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      placeholder={t('Asset name')}
                      aria-label={t('Asset name')}
                      className='h-8 text-xs'
                    />
                    <NativeSelect
                      size='sm'
                      aria-label={t('Category')}
                      value={editCategory}
                      onChange={(event) => setEditCategory(event.target.value)}
                    >
                      <NativeSelectOption value=''>
                        {t('No category')}
                      </NativeSelectOption>
                      {ASSET_CATEGORIES.map((item) => (
                        <NativeSelectOption key={item} value={item}>
                          {categoryLabel(item, t)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <div className='flex items-center gap-1'>
                      <Input
                        value={editTags}
                        onChange={(event) => setEditTags(event.target.value)}
                        placeholder={t('Tags…')}
                        aria-label={t('Tags')}
                        className='h-8 min-w-0 flex-1 text-xs'
                      />
                      <Button
                        type='button'
                        size='xs'
                        disabled={updateMutation.isPending}
                        onClick={() => saveEdit(asset.id)}
                      >
                        {t('Save')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </Dialog>
  )
}
