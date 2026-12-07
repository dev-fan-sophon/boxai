import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getEnabledModels } from '@/features/channels/api'
import { useDebounce } from '@/hooks/use-debounce'

import {
  listRouteCandidates,
  RouteGroupError,
  routeGroupQueryKeys,
  saveRouteGroup,
} from '../api'
import { diffRouteGroups } from '../lib/tiers'
import type { RouteGroup, RouteGroupDraft } from '../types'
import { RoutePreviewPanel } from './route-preview-panel'
import { TierLanes } from './tier-lanes'

type RouteGroupEditorProps = {
  /** The group being edited, or null for a new group. */
  group: RouteGroup | null
  onClose: () => void
}

const NEW_GROUP: RouteGroupDraft = {
  id: 0,
  name: '',
  models: [],
  tiers: [{ members: [] }],
  first_token_timeout_seconds: 0,
  enabled: true,
  revision: 0,
}

/** Edits a route group with a live preview and a change review before save. */
export function RouteGroupEditor(props: RouteGroupEditorProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<RouteGroupDraft>(props.group ?? NEW_GROUP)
  const [reviewing, setReviewing] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const previewDraft = useDebounce(draft, 400)

  const models = useQuery({
    queryKey: ['channels', 'models-enabled'],
    queryFn: getEnabledModels,
    staleTime: 60_000,
  })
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
      props.onClose()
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
      <Dialog
        open
        onOpenChange={(open) => !open && props.onClose()}
        title={props.group ? t('Edit route group') : t('New route group')}
        description={t(
          'Requests for these models use the tiers below instead of channel priority.'
        )}
        contentClassName='sm:max-w-6xl'
        contentHeight='min(80vh, 820px)'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button variant='outline' onClick={props.onClose}>
              {t('Cancel')}
            </Button>
            <Button
              disabled={changes.length === 0 || save.isPending}
              onClick={() => setReviewing(true)}
            >
              {t('Review and save')}
            </Button>
          </>
        }
      >
        <div className='grid gap-4 md:grid-cols-[1fr_1fr_auto_auto]'>
          <div className='space-y-1'>
            <Label htmlFor='route-group-name'>{t('Name')}</Label>
            <Input
              id='route-group-name'
              value={draft.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='route-group-models'>{t('Models')}</Label>
            <MultiSelect
              id='route-group-models'
              options={(models.data?.data ?? []).map((name) => ({
                label: name,
                value: name,
              }))}
              selected={draft.models}
              onChange={(values) => update({ models: values })}
              placeholder={t('Select models')}
            />
          </div>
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

        <div className='grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]'>
          <div className='min-w-0 space-y-2'>
            <h3 className='text-sm font-medium'>{t('Tiers')}</h3>
            {draft.models.length === 0 ? (
              <p className='text-muted-foreground text-sm'>
                {t('Select models to choose the channels that serve them.')}
              </p>
            ) : (
              <TierLanes
                tiers={draft.tiers}
                candidates={candidates.data ?? []}
                onChange={(tiers) => update({ tiers })}
              />
            )}
          </div>
          <div className='min-w-0 space-y-2'>
            <h3 className='text-sm font-medium'>{t('Live preview')}</h3>
            <RoutePreviewPanel draft={previewDraft} />
          </div>
        </div>
      </Dialog>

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
