import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Copy, Heart, Loader2, Repeat2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  updatePlaygroundRun,
  type PlaygroundRun,
} from '@/features/playground/api'
import { cn } from '@/lib/utils'

import { parseRunParams } from '../../lib/runs'
import { parseTranscript } from '../../lib/transcript'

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
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms))
}

function formatParamValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number' || typeof value === 'string') {
    return String(value)
  }
  return JSON.stringify(value)
}

/**
 * Inspects a creation run's prompt, preview, generation recipe parameters,
 * favorite status, folder, and tags, with one-click recipe reuse.
 */
export function RunInspectorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  run: InspectableRun | null
  canEditCloud?: boolean
  onReuse?: (prompt: string, params: Record<string, unknown> | null) => void
  onUpdated?: (updated: PlaygroundRun) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const run = props.run
  const [favorite, setFavorite] = useState(false)
  const [folder, setFolder] = useState('')
  const [tagsText, setTagsText] = useState('')

  useEffect(() => {
    setFavorite(Boolean(run?.favorite))
    setFolder(run?.folder ?? '')
    setTagsText((run?.tags ?? []).join(', '))
  }, [run?.id, run?.favorite, run?.folder, run?.tags, props.open])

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

  if (!run) return null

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

  let preview: React.ReactNode = null
  if (run.modality === 'image' && run.resultUrl) {
    preview = (
      <img
        src={run.resultUrl}
        alt={displayPrompt || t('Generated image')}
        className='bg-muted max-h-64 w-full rounded-xl object-contain'
      />
    )
  } else if (run.modality === 'video' && run.resultUrl) {
    preview = (
      // oxlint-disable-next-line jsx-a11y/media-has-caption -- user generated video
      <video
        controls
        preload='metadata'
        src={run.resultUrl}
        className='max-h-64 w-full rounded-xl bg-black'
      />
    )
  } else if (run.modality === 'audio' && run.resultUrl) {
    preview = (
      // oxlint-disable-next-line jsx-a11y/media-has-caption -- user generated audio
      <audio
        controls
        preload='metadata'
        src={run.resultUrl}
        className='w-full'
      />
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Run details')}
      description={run.model || t('Generation recipe')}
      contentClassName='sm:max-w-xl border-border bg-popover text-foreground'
      footer={
        <div className='flex w-full items-center justify-between gap-2'>
          {canPersist ? (
            <Button
              type='button'
              size='sm'
              variant={favorite ? 'secondary' : 'outline'}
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
          ) : (
            <span />
          )}
          <div className='flex items-center gap-2'>
            {props.onReuse && !transcript && (
              <Button
                type='button'
                size='sm'
                onClick={() => {
                  props.onReuse?.(run.prompt, params)
                  props.onOpenChange(false)
                }}
              >
                <Repeat2 className='size-3.5' aria-hidden='true' />
                {t('Reuse prompt & settings')}
              </Button>
            )}
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => props.onOpenChange(false)}
            >
              {t('Close')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='max-h-[70dvh] space-y-4 overflow-y-auto pr-1'>
        {preview}

        <div className='flex flex-wrap items-center gap-2 text-xs'>
          <span className='bg-muted text-foreground rounded-md px-2 py-0.5 font-mono'>
            {run.model}
          </span>
          <span className='bg-muted text-muted-foreground rounded-md px-2 py-0.5 uppercase'>
            {run.modality}
          </span>
          {run.createdAt ? (
            <span className='text-muted-foreground text-2xs tabular-nums'>
              {formatRunTimestamp(run.createdAt)}
            </span>
          ) : null}
          {run.taskId ? (
            <span className='text-muted-foreground text-2xs font-mono'>
              #{run.taskId}
            </span>
          ) : null}
        </div>

        <div className='space-y-1.5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-xs font-medium'>{t('Prompt')}</span>
            {displayPrompt && (
              <Button
                type='button'
                size='xs'
                variant='ghost'
                onClick={() => {
                  void navigator.clipboard.writeText(displayPrompt)
                  toast.success(t('Copied'))
                }}
              >
                <Copy className='size-3.5' aria-hidden='true' />
                {t('Copy')}
              </Button>
            )}
          </div>
          <p className='border-border/70 bg-muted/30 max-h-40 overflow-y-auto rounded-lg border px-3 py-2 text-xs whitespace-pre-wrap'>
            {displayPrompt || t('(no prompt)')}
          </p>
        </div>

        {paramEntries.length > 0 && (
          <div className='space-y-1.5'>
            <span className='text-xs font-medium'>{t('Parameters')}</span>
            <dl className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
              {paramEntries.map(([key, value]) => (
                <div
                  key={key}
                  className='border-border/70 bg-muted/20 rounded-lg border px-2.5 py-1.5'
                >
                  <dt className='text-muted-foreground text-3xs truncate'>
                    {key}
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
          <div className='border-border/70 space-y-2.5 rounded-xl border p-3'>
            <div className='grid gap-2.5 sm:grid-cols-2'>
              <div className='space-y-1'>
                <Label htmlFor='inspect-run-folder' className='text-xs'>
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
                <Label htmlFor='inspect-run-tags' className='text-xs'>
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
    </Dialog>
  )
}
