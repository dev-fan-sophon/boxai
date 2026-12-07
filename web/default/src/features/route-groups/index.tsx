import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { History, Pencil, Trash2, Wand2 } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import {
  deleteRouteGroup,
  initModelRoutes,
  listModelRoutes,
  routeGroupQueryKeys,
} from './api'
import { RouteGroupEditor } from './components/route-group-editor'
import { RouteGroupRevisionsDialog } from './components/route-group-revisions-dialog'
import type { ModelRoute, RouteGroup } from './types'

type Filter = 'all' | 'unrouted' | 'attention'

/** A row needs attention when it has no route or its route misses channels. */
function needsAttention(row: ModelRoute): boolean {
  return (
    !row.route ||
    !row.route.enabled ||
    row.channels.length === 0 ||
    row.missing_channel_ids.length > 0
  )
}

function RouteStatus(props: { row: ModelRoute }) {
  const { t } = useTranslation()
  const row = props.row
  let label = t('Configured')
  let variant: 'success' | 'warning' | 'neutral' | 'danger' = 'success'
  if (!row.route) {
    label = t('Not configured')
    variant = 'warning'
  } else if (!row.route.enabled) {
    label = t('Disabled')
    variant = 'neutral'
  } else if (row.channels.length === 0) {
    label = t('No live channel')
    variant = 'danger'
  }
  return (
    <StatusBadge
      label={label}
      variant={variant}
      size='sm'
      showDot
      copyable={false}
    />
  )
}

/** Tiers as "#68 ollama-cloud → #69 cline-pass", or the priority fallback. */
function RouteSummary(props: { row: ModelRoute }) {
  const { t } = useTranslation()
  const names = new Map(props.row.channels.map((c) => [c.id, c.name]))
  const label = (id: number) => `#${id} ${names.get(id) ?? ''}`.trim()
  if (!props.row.route) {
    return (
      <span className='text-muted-foreground'>
        {t('Channel priority')}:{' '}
        {props.row.channels.map((c) => label(c.id)).join(', ') || '-'}
      </span>
    )
  }
  return (
    <div className='flex flex-col gap-0.5'>
      <span>
        {props.row.route.tiers
          .map((tier) =>
            tier.members.map((m) => label(m.channel_id)).join(' + ')
          )
          .join(' → ')}
      </span>
      {props.row.missing_channel_ids.length > 0 && (
        <span className='text-warning text-xs'>
          {t('Not in route: {{channels}}', {
            channels: props.row.missing_channel_ids.map(label).join(', '),
          })}
        </span>
      )}
    </div>
  )
}

export function ModelRouting() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<ModelRoute | null>(null)
  const [history, setHistory] = useState<RouteGroup | null>(null)
  const [resetting, setResetting] = useState<ModelRoute | null>(null)
  const [initAll, setInitAll] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const rows = useQuery({
    queryKey: routeGroupQueryKeys.models(),
    queryFn: listModelRoutes,
  })
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
  const reset = useMutation({
    mutationFn: (id: number) => deleteRouteGroup(id),
    onSuccess: () => {
      toast.success(t('Route removed'))
      refresh()
      setResetting(null)
    },
    onError: (error) => toast.error(error.message),
  })
  const init = useMutation({
    mutationFn: () => initModelRoutes([]),
    onSuccess: (result) => {
      const failed = Object.keys(result.failed)
      toast.success(
        t('Configured {{count}} models', { count: result.created.length })
      )
      if (failed.length > 0) {
        toast.error(
          t('Could not configure: {{models}}', { models: failed.join(', ') })
        )
      }
      refresh()
      setInitAll(false)
    },
    onError: (error) => toast.error(error.message),
  })

  const all = rows.data ?? []
  const unrouted = all.filter((row) => !row.route && row.channels.length > 0)
  const query = search.trim().toLowerCase()
  const visible = all.filter((row) => {
    if (query && !row.model.toLowerCase().includes(query)) return false
    if (filter === 'unrouted') return !row.route
    if (filter === 'attention') return needsAttention(row)
    return true
  })

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Model routing')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            size='sm'
            disabled={unrouted.length === 0}
            onClick={() => setInitAll(true)}
          >
            <Wand2 className='mr-1 h-4 w-4' />
            {t('Configure all unrouted ({{count}})', {
              count: unrouted.length,
            })}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <p className='text-muted-foreground mb-4 text-sm'>
            {t(
              'Every live model should have a route: its channels in ordered tiers. A model without a route still follows channel priority.'
            )}
          </p>
          <div className='mb-3 flex flex-wrap items-center gap-2'>
            <Input
              className='w-64'
              placeholder={t('Filter by model...')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <NativeSelect
              aria-label={t('Status')}
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              <NativeSelectOption value='all'>
                {t('All models ({{count}})', { count: all.length })}
              </NativeSelectOption>
              <NativeSelectOption value='unrouted'>
                {t('Not configured ({{count}})', {
                  count: all.filter((row) => !row.route).length,
                })}
              </NativeSelectOption>
              <NativeSelectOption value='attention'>
                {t('Needs attention ({{count}})', {
                  count: all.filter(needsAttention).length,
                })}
              </NativeSelectOption>
            </NativeSelect>
          </div>
          <StaticDataTable
            data={visible}
            getRowKey={(row) => row.model}
            emptyContent={
              rows.isLoading ? t('Loading...') : t('No models match')
            }
            columns={[
              {
                id: 'model',
                header: t('Model'),
                cellClassName: 'font-mono text-sm',
                cell: (row) => row.model,
              },
              {
                id: 'route',
                header: t('Route'),
                cellClassName: 'text-sm',
                cell: (row) => <RouteSummary row={row} />,
              },
              {
                id: 'status',
                header: t('Status'),
                cell: (row) => <RouteStatus row={row} />,
              },
              {
                id: 'actions',
                header: t('Actions'),
                className: 'text-right',
                cell: (row) => (
                  <div className='flex justify-end gap-1'>
                    <Button
                      variant={row.route ? 'ghost' : 'outline'}
                      size='sm'
                      aria-label={row.route ? t('Edit') : t('Configure')}
                      onClick={() => setEditing(row)}
                    >
                      <Pencil className='h-4 w-4' />
                      {!row.route && (
                        <span className='ml-1'>{t('Configure')}</span>
                      )}
                    </Button>
                    {row.route && (
                      <>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Revision history')}
                          onClick={() => setHistory(row.route)}
                        >
                          <History className='h-4 w-4' />
                        </Button>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Remove route')}
                          onClick={() => setResetting(row)}
                        >
                          <Trash2 className='h-4 w-4' />
                        </Button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {/* SectionPageLayout renders only its slots, so dialogs live beside it. */}
      {editing && (
        <RouteGroupEditor
          model={editing.model}
          group={editing.route}
          channels={editing.channels}
          onClose={() => setEditing(null)}
        />
      )}
      <RouteGroupRevisionsDialog
        group={history}
        onOpenChange={(open) => !open && setHistory(null)}
      />
      <ConfirmDialog
        open={resetting !== null}
        onOpenChange={(open) => !open && setResetting(null)}
        title={t('Remove route')}
        desc={t(
          '{{model}} goes back to channel priority routing immediately.',
          {
            model: resetting?.model ?? '',
          }
        )}
        destructive
        isLoading={reset.isPending}
        handleConfirm={() =>
          resetting?.route && reset.mutate(resetting.route.id)
        }
      />
      <ConfirmDialog
        open={initAll}
        onOpenChange={setInitAll}
        title={t('Configure all unrouted models')}
        desc={t(
          'Creates a route for {{count}} models from their current channel priorities: one tier per priority level, highest first. Routing behaves the same until you edit the tiers.',
          { count: unrouted.length }
        )}
        confirmText={t('Configure')}
        isLoading={init.isPending}
        handleConfirm={() => init.mutate()}
      />
    </>
  )
}
