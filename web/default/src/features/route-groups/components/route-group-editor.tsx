import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useDebounce } from '@/hooks/use-debounce'

import {
  listRouteCandidates,
  RouteGroupError,
  routeGroupQueryKeys,
  saveRouteGroup,
} from '../api'
import { diffRouteGroups } from '../lib/tiers'
import type { RouteCandidate, RouteGroup, RouteGroupDraft } from '../types'
import { RoutePreviewPanel } from './route-preview-panel'
import { TierLanes } from './tier-lanes'

type RouteGroupEditorProps = {
  model: string
  /** The model's saved route, or null when it has none and is not served. */
  group: RouteGroup | null
  /** Enabled channels serving the model, used to start a new route. */
  channels: RouteCandidate[]
}

/** A new route starts with every serving channel in one tier. */
function newRoute(model: string, channels: RouteCandidate[]): RouteGroupDraft {
  return {
    id: 0,
    name: model,
    models: [model],
    tiers: [
      { members: channels.map((c) => ({ channel_id: c.id, weight: 100 })) },
    ],
    first_token_timeout_seconds: 0,
    enabled: true,
    revision: 0,
  }
}

/**
 * Edits a model's route inline with a live preview and a change review
 * before save. Keyed by model and revision, so a saved route starts fresh.
 */
export function RouteGroupEditor(props: RouteGroupEditorProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<RouteGroupDraft>(
    () => props.group ?? newRoute(props.model, props.channels)
  )
  const [reviewing, setReviewing] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const previewDraft = useDebounce(draft, 400)

  const candidates = useQuery({
    queryKey: routeGroupQueryKeys.candidates(draft.models),
    queryFn: () => listRouteCandidates(draft.models),
    enabled: draft.models.length > 0,
  })
  const save = useMutation({
    mutationFn: () => saveRouteGroup(draft),
    onSuccess: () => {
      toast.success(t('Route group saved'))
      queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
      setReviewing(false)
    },
    onError: (error) => {
      setReviewing(false)
      setProblems(error instanceof RouteGroupError ? error.problems : [])
      toast.error(error.message)
    },
  })

  const changes = diffRouteGroups(props.group, draft)
  const update = (patch: Partial<RouteGroupDraft>) =>
    setDraft((current) => ({ ...current, ...patch }))

  return (
    <>
      <div className='flex flex-col gap-4'>
        <div className='flex flex-wrap items-end gap-4'>
          <div className='space-y-1'>
            <Label htmlFor='route-group-timeout'>
              {t('First token timeout (s)')}
            </Label>
            <Input
              id='route-group-timeout'
              type='number'
              min={0}
              max={600}
              className='w-32'
              value={draft.first_token_timeout_seconds}
              onChange={(e) =>
                update({
                  first_token_timeout_seconds: Math.max(
                    0,
                    Math.floor(Number(e.target.value) || 0)
                  ),
                })
              }
            />
          </div>
          <div className='flex items-end gap-2 pb-2'>
            <Switch
              id='route-group-enabled'
              checked={draft.enabled}
              onCheckedChange={(enabled) => update({ enabled })}
            />
            <Label htmlFor='route-group-enabled'>{t('Enabled')}</Label>
          </div>
        </div>

        {problems.length > 0 && (
          <ul className='text-destructive list-disc space-y-1 pl-5 text-xs'>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}

        <div className='grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]'>
          <div className='min-w-0 space-y-2'>
            <h3 className='text-sm font-medium'>{t('Tiers')}</h3>
            <TierLanes
              tiers={draft.tiers}
              candidates={candidates.data ?? []}
              onChange={(tiers) => update({ tiers })}
            />
          </div>
          <div className='min-w-0 space-y-2'>
            <h3 className='text-sm font-medium'>{t('Live preview')}</h3>
            <RoutePreviewPanel draft={previewDraft} />
          </div>
        </div>
        <div className='flex justify-end gap-2 border-t pt-3'>
          <Button
            variant='outline'
            disabled={changes.length === 0 || save.isPending}
            onClick={() =>
              setDraft(props.group ?? newRoute(props.model, props.channels))
            }
          >
            {t('Discard changes')}
          </Button>
          <Button
            disabled={
              (props.group !== null && changes.length === 0) || save.isPending
            }
            onClick={() => setReviewing(true)}
          >
            {props.group ? t('Review and save') : t('Create route')}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={reviewing}
        onOpenChange={setReviewing}
        title={t('Review changes')}
        desc={
          <ul className='list-disc space-y-1 pl-5 text-sm'>
            {changes.map((change) => (
              <li key={t(change.key, change.values)}>
                {t(change.key, change.values)}
              </li>
            ))}
          </ul>
        }
        confirmText={t('Save')}
        isLoading={save.isPending}
        handleConfirm={() => save.mutate()}
      />
    </>
  )
}
