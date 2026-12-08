import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import {
  History,
  Layers,
  Pencil,
  Plus,
  Server,
  Trash2,
  Wand2,
} from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { getMonitorChannelSummaries } from '@/features/monitor/api'
import { MonitorStatusDot } from '@/features/monitor/components/monitor-status'
import { formatPercent } from '@/features/monitor/lib/monitor'
import type { MonitorChannelSummary } from '@/features/monitor/types'

import {
  deleteRouteGroup,
  initModelRoutes,
  listModelRoutes,
  routeGroupQueryKeys,
} from './api'
import { AddChannelToRoutesDialog } from './components/add-channel-to-routes-dialog'
import { RouteGroupEditor } from './components/route-group-editor'
import { RouteGroupRevisionsDialog } from './components/route-group-revisions-dialog'
import type { ModelRoute, RouteGroup } from './types'

type Filter = 'all' | 'unrouted' | 'attention' | 'single'

/** Route members whose channel is disabled or no longer serves the model. */
function unavailableMembers(row: ModelRoute): number[] {
  const live = new Set(row.channels.map((c) => c.id))
  return (row.route?.tiers ?? [])
    .flatMap((tier) => tier.members.map((m) => m.channel_id))
    .filter((id) => !live.has(id))
}

/**
 * A row needs attention when it has no route, its route misses channels, or
 * lists channels that cannot serve it.
 */
function needsAttention(row: ModelRoute): boolean {
  return (
    !row.route ||
    !row.route.enabled ||
    row.channels.length === 0 ||
    row.missing_channel_ids.length > 0 ||
    unavailableMembers(row).length > 0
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
  } else if (unavailableMembers(row).length > 0) {
    label = t('Member unavailable')
    variant = 'warning'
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

/**
 * Tiers as "#68 ollama-cloud → #69 cline-pass", each member with its 1-hour
 * health and, in shared tiers, its weight; or the priority fallback.
 */
function RouteSummary(props: {
  row: ModelRoute
  health: Map<number, MonitorChannelSummary>
}) {
  const { t } = useTranslation()
  const row = props.row
  const names = new Map(row.channels.map((c) => [c.id, c.name]))
  const label = (id: number) => `#${id} ${names.get(id) ?? ''}`.trim()
  const unavailable = new Set(unavailableMembers(row))
  const member = (id: number, weight?: number) => {
    const health = props.health.get(id)
    return (
      <span
        key={id}
        className='inline-flex items-center gap-1'
        title={
          health
            ? t('1h availability {{value}}', {
                value: formatPercent(health.availability, 1),
              })
            : undefined
        }
      >
        {health && !unavailable.has(id) && (
          <MonitorStatusDot status={health.status} className='size-2' />
        )}
        <span
          className={unavailable.has(id) ? 'text-destructive line-through' : ''}
        >
          {label(id)}
        </span>
        {weight !== undefined && (
          <span className='text-muted-foreground text-xs'>×{weight}</span>
        )}
      </span>
    )
  }
  if (!row.route) {
    return (
      <span className='text-muted-foreground'>
        {t('Channel priority')}:{' '}
        {row.channels.map((c) => label(c.id)).join(', ') || '-'}
      </span>
    )
  }
  return (
    <div className='flex flex-col gap-0.5'>
      <span className='flex flex-wrap items-center gap-x-1.5 gap-y-0.5'>
        {row.route.tiers.map((tier, index) => (
          <span
            key={tier.members.map((m) => m.channel_id).join('+')}
            className='inline-flex items-center gap-1.5'
          >
            {index > 0 && <span className='text-muted-foreground'>→</span>}
            {tier.members.map((m, i) => (
              <span key={m.channel_id} className='inline-flex items-center'>
                {i > 0 && <span className='text-muted-foreground me-1'>+</span>}
                {member(
                  m.channel_id,
                  tier.members.length > 1 ? m.weight : undefined
                )}
              </span>
            ))}
          </span>
        ))}
      </span>
      {unavailable.size > 0 && (
        <span className='text-destructive text-xs'>
          {t('Cannot serve: {{channels}}', {
            channels: [...unavailable].map((id) => `#${id}`).join(', '),
          })}
        </span>
      )}
      {row.missing_channel_ids.length > 0 && (
        <span className='text-warning text-xs'>
          {t('Not in route: {{channels}}', {
            channels: row.missing_channel_ids.map(label).join(', '),
          })}
        </span>
      )}
      {row.channels.length === 1 && (
        <span className='text-muted-foreground text-xs'>
          {t('Single channel: no failover')}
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
  const [bulkAdd, setBulkAdd] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const rows = useQuery({
    queryKey: routeGroupQueryKeys.models(),
    queryFn: listModelRoutes,
  })
  const summaries = useQuery({
    queryKey: ['monitor', 'channel-summaries'],
    queryFn: getMonitorChannelSummaries,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const health = new Map(
    (summaries.data ?? []).map((item) => [item.channel_id, item])
  )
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
    if (filter === 'single') return row.channels.length === 1
    return true
  })

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Model routing')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button size='sm' variant='outline' render={<Link to='/channels' />}>
            <Server className='mr-1 h-4 w-4' />
            {t('Channels')}
          </Button>
          <Button
            size='sm'
            variant='outline'
            render={
              <Link to='/models/$section' params={{ section: 'metadata' }} />
            }
          >
            <Layers className='mr-1 h-4 w-4' />
            {t('Models')}
          </Button>
          <Button
            size='sm'
            variant='outline'
            disabled={all.length === 0}
            onClick={() => setBulkAdd(true)}
          >
            <Plus className='mr-1 h-4 w-4' />
            {t('Add channel to routes')}
          </Button>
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
              <NativeSelectOption value='single'>
                {t('Single channel ({{count}})', {
                  count: all.filter((row) => row.channels.length === 1).length,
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
                cell: (row) => <RouteSummary row={row} health={health} />,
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
      {bulkAdd && (
        <AddChannelToRoutesDialog
          rows={all}
          onClose={() => setBulkAdd(false)}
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
