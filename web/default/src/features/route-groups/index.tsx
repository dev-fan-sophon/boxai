import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ArrowLeft, Plus, Trash2, Wand2 } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import {
  DetailEmpty,
  DetailPane,
  DetailSection,
  MasterDetail,
  MasterList,
  MasterListItem,
} from '@/components/master-detail'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  getMonitorChannelSummaries,
  getMonitorModel,
} from '@/features/monitor/api'
import {
  AvailabilitySparkline,
  MonitorStatusBadge,
  MonitorStatusDot,
} from '@/features/monitor/components/monitor-status'
import { formatMs, formatPercent } from '@/features/monitor/lib/monitor'
import type { MonitorChannelSummary } from '@/features/monitor/types'

import {
  deleteRouteGroup,
  initModelRoutes,
  listModelRoutes,
  routeGroupQueryKeys,
} from './api'
import { AddChannelToRoutesDialog } from './components/add-channel-to-routes-dialog'
import { RouteGroupEditor } from './components/route-group-editor'
import { RouteRevisions } from './components/route-revisions'
import { needsAttention, unavailableMembers } from './lib/route-status'
import type { ModelRoute } from './types'

const route = getRouteApi('/_authenticated/channels/model-routing')

type Filter = 'all' | 'attention' | 'single'

function RouteStatus(props: { row: ModelRoute }) {
  const { t } = useTranslation()
  const row = props.row
  let label = t('Configured')
  let variant: 'success' | 'warning' | 'neutral' | 'danger' = 'success'
  if (!row.route) {
    label = t('Not configured')
    variant = 'danger'
  } else if (!row.route.enabled) {
    label = t('Disabled')
    variant = 'neutral'
  } else if (row.channels.length === 0) {
    label = t('No live channel')
    variant = 'danger'
  } else if (unavailableMembers(row).length > 0) {
    label = t('Member unavailable')
    variant = 'warning'
  } else if (row.missing_channel_ids.length > 0) {
    label = t('Not in route')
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

/** "T1 ollama-cloud + cline-pass → T2 opencode" as compact text. */
function tierSummary(row: ModelRoute): string {
  if (!row.route) return ''
  const names = new Map(row.channels.map((c) => [c.id, c.name]))
  return row.route.tiers
    .map((tier) =>
      tier.members
        .map((m) => names.get(m.channel_id) ?? `#${m.channel_id}`)
        .join(' + ')
    )
    .join(' → ')
}

export function ModelRouting() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [initAll, setInitAll] = useState(false)
  const [bulkAdd, setBulkAdd] = useState(false)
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
  const health = useMemo(
    () =>
      new Map((summaries.data ?? []).map((item) => [item.channel_id, item])),
    [summaries.data]
  )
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
      queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
      setInitAll(false)
    },
    onError: (error) => toast.error(error.message),
  })

  const all = useMemo(
    () => [...(rows.data ?? [])].sort((a, b) => a.model.localeCompare(b.model)),
    [rows.data]
  )
  const unrouted = all.filter((row) => !row.route && row.channels.length > 0)
  const needle = query.trim().toLowerCase()
  const counts = { all: 0, attention: 0, single: 0 }
  const visible = all.filter((row) => {
    if (needle && !row.model.toLowerCase().includes(needle)) return false
    counts.all++
    if (needsAttention(row)) counts.attention++
    if (row.channels.length === 1) counts.single++
    if (filter === 'attention') return needsAttention(row)
    if (filter === 'single') return row.channels.length === 1
    return true
  })
  const select = (model: string | undefined) =>
    void navigate({ search: (previous) => ({ ...previous, model }) })
  const selected = all.find((row) => row.model === search.model)

  let items
  if (rows.isLoading) {
    items = (
      <li className='text-muted-foreground p-4 text-sm'>{t('Loading...')}</li>
    )
  } else if (visible.length === 0) {
    items = (
      <li className='text-muted-foreground p-4 text-sm'>
        {t('No models match')}
      </li>
    )
  } else {
    items = visible.map((row) => (
      <MasterListItem
        key={row.model}
        selected={row.model === search.model}
        onSelect={() => select(row.model)}
      >
        <div className='flex min-w-0 items-center gap-2'>
          <span className='min-w-0 flex-1 truncate font-mono text-sm'>
            {row.model}
          </span>
          {needsAttention(row) && <RouteStatus row={row} />}
        </div>
        <span className='text-muted-foreground truncate text-xs'>
          {tierSummary(row) || t('No route')}
        </span>
      </MasterListItem>
    ))
  }

  let detail
  if (selected) {
    detail = (
      <ModelRouteDetail key={selected.model} row={selected} health={health} />
    )
  } else {
    detail = (
      <DetailEmpty>
        {t('Select a model to see its route, health and revision history.')}
      </DetailEmpty>
    )
  }

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>
          <span className='flex min-w-0 items-center gap-2'>
            {search.model !== undefined && (
              <Button
                variant='ghost'
                size='icon-sm'
                className='lg:hidden'
                aria-label={t('All models')}
                onClick={() => select(undefined)}
              >
                <ArrowLeft className='size-4' />
              </Button>
            )}
            <span className='truncate'>{t('Model routing')}</span>
          </span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            size='sm'
            variant='outline'
            disabled={all.length === 0}
            onClick={() => setBulkAdd(true)}
          >
            <Plus data-icon='inline-start' />
            {t('Add channel to routes')}
          </Button>
          {unrouted.length > 0 && (
            <Button size='sm' onClick={() => setInitAll(true)}>
              <Wand2 data-icon='inline-start' />
              {t('Configure all unrouted ({{count}})', {
                count: unrouted.length,
              })}
            </Button>
          )}
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <MasterDetail
            showDetail={search.model !== undefined}
            list={
              <MasterList
                toolbar={
                  <>
                    <Input
                      placeholder={t('Filter by model...')}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <SegmentedControl<Filter>
                      size='sm'
                      aria-label={t('Filter models')}
                      value={filter}
                      onValueChange={setFilter}
                      options={[
                        { value: 'all', label: `${t('All')} ${counts.all}` },
                        {
                          value: 'attention',
                          label: `${t('Needs attention')} ${counts.attention}`,
                        },
                        {
                          value: 'single',
                          label: `${t('Single channel')} ${counts.single}`,
                        },
                      ]}
                    />
                  </>
                }
                footer={t(
                  'A model without a route serves no requests. Every live model needs one.'
                )}
              >
                {items}
              </MasterList>
            }
            detail={detail}
          />
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {bulkAdd && (
        <AddChannelToRoutesDialog
          rows={all}
          onClose={() => setBulkAdd(false)}
        />
      )}
      <ConfirmDialog
        open={initAll}
        onOpenChange={setInitAll}
        title={t('Configure all unrouted models')}
        desc={t(
          'Creates a route for {{count}} models with every channel that serves them in one tier. Edit the tiers afterwards to set the failover order.',
          { count: unrouted.length }
        )}
        confirmText={t('Configure')}
        isLoading={init.isPending}
        handleConfirm={() => init.mutate()}
      />
    </>
  )
}

/** Health, route editor, serving channels and history of one model. */
function ModelRouteDetail(props: {
  row: ModelRoute
  health: Map<number, MonitorChannelSummary>
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const row = props.row
  const [removing, setRemoving] = useState(false)
  const monitor = useQuery({
    queryKey: ['monitor', 'model', row.model, '24h'],
    queryFn: () => getMonitorModel(row.model, '24h'),
    retry: false,
    refetchInterval: 60_000,
  })
  const remove = useMutation({
    mutationFn: (id: number) => deleteRouteGroup(id),
    onSuccess: () => {
      toast.success(t('Route removed'))
      queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
      setRemoving(false)
    },
    onError: (error) => toast.error(error.message),
  })
  const stats = monitor.data?.stats
  const unavailable = new Set(unavailableMembers(row))
  const routed = new Set(
    (row.route?.tiers ?? []).flatMap((tier) =>
      tier.members.map((member) => member.channel_id)
    )
  )
  const metrics = [
    {
      label: t('Availability'),
      value: formatPercent(stats?.availability ?? null, 2),
    },
    { label: t('Requests'), value: stats ? String(stats.requests) : '-' },
    {
      label: t('Failover rate'),
      value: formatPercent(stats ? stats.failover_rate : null, 1),
    },
    {
      label: t('Non-stream p95 latency'),
      value: formatMs(stats?.latency_p95_ms),
    },
    { label: t('TTFT p95'), value: formatMs(stats?.ttft_p95_ms) },
  ]

  const header = (
    <div className='flex flex-wrap items-center justify-between gap-3'>
      <div className='flex min-w-0 flex-wrap items-center gap-2'>
        <h2 className='truncate font-mono text-lg font-semibold'>
          {row.model}
        </h2>
        <RouteStatus row={row} />
        {stats && <MonitorStatusBadge status={stats.status} />}
      </div>
      {row.route && (
        <Button
          variant='outline'
          size='sm'
          className='text-destructive'
          onClick={() => setRemoving(true)}
        >
          <Trash2 data-icon='inline-start' />
          {t('Remove route')}
        </Button>
      )}
    </div>
  )

  return (
    <>
      <DetailPane
        header={header}
        sections={[
          { id: 'health', title: t('Health') },
          { id: 'route', title: t('Route') },
          { id: 'channels', title: `${t('Channels')} ${row.channels.length}` },
          { id: 'history', title: t('Revision history'), hidden: !row.route },
        ]}
      >
        <DetailSection
          id='health'
          title={t('Health')}
          description={t('Last 24 hours')}
          actions={
            <Button
              variant='outline'
              size='sm'
              render={
                <Link
                  to='/admin/monitor/$section'
                  params={{ section: 'models' }}
                  search={{ model: row.model }}
                />
              }
            >
              {t('Open in monitor')}
            </Button>
          }
        >
          <div className='flex flex-col gap-3'>
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5'>
              {metrics.map((metric) => (
                <div key={metric.label} className='rounded-lg border p-3'>
                  <p className='text-muted-foreground truncate text-xs'>
                    {metric.label}
                  </p>
                  <p className='mt-1 text-lg font-semibold tabular-nums'>
                    {metric.value}
                  </p>
                </div>
              ))}
            </div>
            {monitor.data && (stats?.requests ?? 0) > 0 && (
              <AvailabilitySparkline
                values={monitor.data.series.map((point) =>
                  point.availability == null ? -1 : point.availability
                )}
                className='h-10'
              />
            )}
          </div>
        </DetailSection>

        <DetailSection
          id='route'
          title={t('Route')}
          description={t(
            'Requests for this model try the tiers in order. Channels left out of the route never serve it.'
          )}
        >
          {!row.route && (
            <p className='text-destructive mb-3 text-sm'>
              {t(
                'This model has no route, so its requests fail. Create one below.'
              )}
            </p>
          )}
          <RouteGroupEditor
            key={`${row.model}:${row.route?.revision ?? 0}`}
            model={row.model}
            group={row.route}
            channels={row.channels}
          />
        </DetailSection>

        <DetailSection
          id='channels'
          title={t('Channels')}
          description={t('Enabled channels that list this model.')}
        >
          {row.channels.length === 0 ? (
            <p className='text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm'>
              {t('No enabled channel lists this model.')}
            </p>
          ) : (
            <ul className='divide-y rounded-lg border'>
              {row.channels.map((channel) => {
                const summary = props.health.get(channel.id)
                return (
                  <li
                    key={channel.id}
                    className='flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm'
                  >
                    {summary && (
                      <MonitorStatusDot
                        status={summary.status}
                        className='size-2'
                      />
                    )}
                    <Link
                      to='/channels'
                      search={{ id: channel.id }}
                      className='hover:text-primary min-w-0 flex-1 truncate hover:underline'
                    >
                      {channel.name}
                      <span className='text-muted-foreground ms-1.5 font-mono text-xs'>
                        #{channel.id}
                      </span>
                    </Link>
                    {summary && summary.attempts > 0 && (
                      <span className='text-muted-foreground text-xs tabular-nums'>
                        {formatPercent(summary.availability, 1)}
                      </span>
                    )}
                    {unavailable.has(channel.id) && (
                      <StatusBadge
                        label={t('Unavailable')}
                        variant='danger'
                        size='sm'
                        copyable={false}
                      />
                    )}
                    {!routed.has(channel.id) && (
                      <StatusBadge
                        label={t('Not in route')}
                        variant='warning'
                        size='sm'
                        copyable={false}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </DetailSection>

        {row.route && (
          <DetailSection id='history' title={t('Revision history')}>
            <RouteRevisions group={row.route} />
          </DetailSection>
        )}
      </DetailPane>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('Remove route')}
        desc={t(
          '{{model}} stops serving requests immediately until it gets a new route.',
          { model: row.model }
        )}
        destructive
        isLoading={remove.isPending}
        handleConfirm={() => row.route && remove.mutate(row.route.id)}
      />
    </>
  )
}
