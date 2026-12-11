import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { GroupBadge } from '@/components/group-badge'
import { Power, Trash2 } from '@/components/icons'
import {
  DetailEmpty,
  DetailPane,
  DetailSection,
  MasterDetail,
  MasterList,
  MasterListItem,
} from '@/components/master-detail'
import { ProviderBadge } from '@/components/provider-badge'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  listModelRoutes,
  routeGroupQueryKeys,
} from '@/features/route-groups/api'
import type { ModelRoute } from '@/features/route-groups/types'

import { getModels, getVendors } from '../api'
import {
  getModelStatusConfig,
  getNameRuleConfig,
  getQuotaTypeConfig,
} from '../constants'
import {
  handleDeleteModel,
  handleToggleModelStatus,
  modelsQueryKeys,
  vendorsQueryKeys,
} from '../lib'
import type { Model, Vendor } from '../types'
import { ModelEditor } from './drawers/model-editor'

const route = getRouteApi('/_authenticated/models/$section')
const PAGE_SIZE = 100

type Filter = 'all' | 'unrouted' | 'disabled'

/** Every model, read page by page (the API caps a page at 100). */
async function getAllModels(): Promise<Model[]> {
  const all: Model[] = []
  for (let page = 1; ; page++) {
    const response = await getModels({ p: page, page_size: PAGE_SIZE })
    if (!response.success || !response.data) {
      throw new Error(response.message || 'Failed to load models')
    }
    all.push(...response.data.items)
    if (
      response.data.items.length < PAGE_SIZE ||
      all.length >= response.data.total
    ) {
      return all
    }
  }
}

/**
 * The model metadata workspace: models on the left, the selected model's
 * overview, route and metadata on the right.
 */
export function ModelsWorkspace() {
  const { t } = useTranslation()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const modelsQuery = useQuery({
    queryKey: modelsQueryKeys.list({ page_size: -1 }),
    queryFn: getAllModels,
  })
  const vendorsQuery = useQuery({
    queryKey: vendorsQueryKeys.list(),
    queryFn: () => getVendors({ page_size: 1000 }),
  })
  const routesQuery = useQuery({
    queryKey: routeGroupQueryKeys.models(),
    queryFn: listModelRoutes,
  })
  const vendors = useMemo(
    () =>
      new Map(
        (vendorsQuery.data?.data?.items ?? []).map((vendor) => [
          vendor.id,
          vendor,
        ])
      ),
    [vendorsQuery.data]
  )
  const routes = useMemo(
    () => new Map((routesQuery.data ?? []).map((row) => [row.model, row])),
    [routesQuery.data]
  )
  const models = useMemo(
    () =>
      [...(modelsQuery.data ?? [])].sort((a, b) =>
        a.model_name.localeCompare(b.model_name)
      ),
    [modelsQuery.data]
  )
  const select = (id: number | 'new' | undefined) =>
    void navigate({ search: (previous) => ({ ...previous, id }) })

  const needle = query.trim().toLowerCase()
  const counts = { all: 0, unrouted: 0, disabled: 0 }
  const isUnrouted = (model: Model) =>
    model.status === 1 &&
    model.name_rule === 0 &&
    !routes.get(model.model_name)?.route
  const visible = models.filter((model) => {
    if (needle && !model.model_name.toLowerCase().includes(needle)) {
      return false
    }
    counts.all++
    if (isUnrouted(model)) counts.unrouted++
    if (model.status !== 1) counts.disabled++
    if (filter === 'unrouted') return isUnrouted(model)
    if (filter === 'disabled') return model.status !== 1
    return true
  })
  const selected =
    typeof search.id === 'number'
      ? models.find((model) => model.id === search.id)
      : undefined

  let items
  if (modelsQuery.isLoading) {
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
    items = visible.map((model) => {
      const vendor = model.vendor_id ? vendors.get(model.vendor_id) : undefined
      const enabled = model.status === 1
      return (
        <MasterListItem
          key={model.id}
          selected={model.id === search.id}
          onSelect={() => select(model.id)}
        >
          <span
            className={
              enabled
                ? 'min-w-0 truncate font-mono text-sm'
                : 'text-muted-foreground min-w-0 truncate font-mono text-sm line-through'
            }
          >
            {model.model_name}
          </span>
          <span className='text-muted-foreground flex min-w-0 items-center gap-2 text-xs'>
            {vendor && <span className='truncate'>{vendor.name}</span>}
            <span>
              {t('{{count}} channels', {
                count: model.bound_channels?.length ?? 0,
              })}
            </span>
            {isUnrouted(model) && (
              <span className='text-warning'>{t('No route')}</span>
            )}
          </span>
        </MasterListItem>
      )
    })
  }

  let detail
  if (search.id === 'new') {
    detail = (
      <div className='bg-card ring-border h-full overflow-y-auto rounded-2xl p-4 ring-1 sm:p-5'>
        <ModelEditor
          currentRow={null}
          onSaved={() => select(undefined)}
          onCancel={() => select(undefined)}
        />
      </div>
    )
  } else if (selected) {
    detail = (
      <ModelDetail
        key={selected.id}
        model={selected}
        vendor={
          selected.vendor_id ? vendors.get(selected.vendor_id) : undefined
        }
        route={routes.get(selected.model_name)}
        onDeleted={() => select(undefined)}
      />
    )
  } else {
    detail = (
      <DetailEmpty>
        {t('Select a model to see its channels, route and metadata.')}
      </DetailEmpty>
    )
  }

  return (
    <MasterDetail
      showDetail={search.id !== undefined}
      list={
        <MasterList
          toolbar={
            <>
              <Input
                placeholder={t('Filter by model name...')}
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
                    value: 'unrouted',
                    label: `${t('No route')} ${counts.unrouted}`,
                  },
                  {
                    value: 'disabled',
                    label: `${t('Disabled')} ${counts.disabled}`,
                  },
                ]}
              />
            </>
          }
          footer={t('{{count}} models', { count: models.length })}
        >
          {items}
        </MasterList>
      }
      detail={detail}
    />
  )
}

function ModelDetail(props: {
  model: Model
  vendor: Vendor | undefined
  route: ModelRoute | undefined
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const model = props.model
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const statusConfig = getModelStatusConfig(t)[model.status === 1 ? 1 : 0]
  const nameRule = getNameRuleConfig(t)[(model.name_rule ?? 0) as 0]
  const quotaTypes = getQuotaTypeConfig(t)
  const routeRow = props.route
  const channelNames = new Map(
    (routeRow?.channels ?? []).map((channel) => [channel.id, channel.name])
  )

  const toggle = async () => {
    setToggling(true)
    try {
      await handleToggleModelStatus(model.id, model.status, queryClient)
      await queryClient.invalidateQueries({ queryKey: modelsQueryKeys.all })
    } finally {
      setToggling(false)
    }
  }

  const header = (
    <div className='flex flex-wrap items-center justify-between gap-3'>
      <div className='flex min-w-0 flex-wrap items-center gap-2'>
        <h2 className='truncate font-mono text-lg font-semibold'>
          {model.model_name}
        </h2>
        <StatusBadge
          label={statusConfig.label}
          variant={statusConfig.variant}
          size='sm'
          showDot
          copyable={false}
        />
        {props.vendor && (
          <ProviderBadge
            iconKey={props.vendor.icon}
            label={props.vendor.name}
          />
        )}
      </div>
      <div className='flex items-center gap-2'>
        <Button
          variant='outline'
          size='sm'
          disabled={toggling}
          onClick={toggle}
        >
          <Power data-icon='inline-start' />
          {model.status === 1 ? t('Disable') : t('Enable')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          className='text-destructive'
          onClick={() => setDeleteOpen(true)}
        >
          <Trash2 data-icon='inline-start' />
          {t('Delete')}
        </Button>
      </div>
    </div>
  )

  return (
    <>
      <DetailPane
        header={header}
        sections={[
          { id: 'overview', title: t('Overview') },
          { id: 'route', title: t('Route') },
          { id: 'metadata', title: t('Metadata') },
        ]}
      >
        <DetailSection id='overview' title={t('Overview')}>
          <dl className='grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2'>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('Match Type')}
              </dt>
              <dd>
                {nameRule?.label ?? '-'}
                {model.name_rule !== 0 && model.matched_count
                  ? ` (${model.matched_count})`
                  : ''}
              </dd>
            </div>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('Quota Types')}
              </dt>
              <dd>
                {(model.quota_types ?? [])
                  .map((type) => quotaTypes[type]?.label ?? String(type))
                  .join(', ') || '-'}
              </dd>
            </div>
            <div className='sm:col-span-2'>
              <dt className='text-muted-foreground mb-1 text-xs'>
                {t('Bound Channels')}
              </dt>
              <dd className='flex flex-wrap gap-1.5'>
                {(model.bound_channels ?? []).length === 0
                  ? '-'
                  : (model.bound_channels ?? []).map((channel) => (
                      <StatusBadge
                        key={channel.name}
                        label={channel.name}
                        autoColor={channel.name}
                        size='sm'
                      />
                    ))}
              </dd>
            </div>
            <div className='sm:col-span-2'>
              <dt className='text-muted-foreground mb-1 text-xs'>
                {t('Enable Groups')}
              </dt>
              <dd className='flex flex-wrap gap-1.5'>
                {(model.enable_groups ?? []).length === 0
                  ? '-'
                  : (model.enable_groups ?? []).map((group) => (
                      <GroupBadge key={group} group={group} size='sm' />
                    ))}
              </dd>
            </div>
            {(model.matched_models ?? []).length > 0 && (
              <div className='sm:col-span-2'>
                <dt className='text-muted-foreground mb-1 text-xs'>
                  {t('Matched models')}
                </dt>
                <dd className='flex flex-wrap gap-1.5 font-mono text-xs'>
                  {(model.matched_models ?? []).join(', ')}
                </dd>
              </div>
            )}
          </dl>
        </DetailSection>

        <DetailSection
          id='route'
          title={t('Route')}
          actions={
            <Button
              variant='outline'
              size='sm'
              render={
                <Link
                  to='/channels/model-routing'
                  search={{ model: model.model_name }}
                />
              }
            >
              {routeRow?.route ? t('Edit route') : t('Configure')}
            </Button>
          }
        >
          {routeRow?.route ? (
            <ol className='flex flex-col gap-2'>
              {routeRow.route.tiers.map((tier, index) => (
                <li
                  key={tier.members.map((m) => m.channel_id).join('+')}
                  className='flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm'
                >
                  <StatusBadge
                    label={`T${index + 1}`}
                    variant={index === 0 ? 'info' : 'neutral'}
                    size='sm'
                    copyable={false}
                  />
                  {tier.members.map((member) => (
                    <Link
                      key={member.channel_id}
                      to='/channels'
                      search={{ id: member.channel_id }}
                      className='hover:text-primary hover:underline'
                    >
                      {channelNames.get(member.channel_id) ??
                        `#${member.channel_id}`}
                      {tier.members.length > 1 && (
                        <span className='text-muted-foreground ms-1 text-xs'>
                          ×{member.weight}
                        </span>
                      )}
                    </Link>
                  ))}
                </li>
              ))}
            </ol>
          ) : (
            <p className='text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm'>
              {model.name_rule === 0
                ? t(
                    'This model has no route, so its requests fail. Configure one in model routing.'
                  )
                : t('Routes are set per concrete model name.')}
            </p>
          )}
        </DetailSection>

        <DetailSection id='metadata' title={t('Metadata')}>
          <ModelEditor
            key={model.id}
            currentRow={model}
            onSaved={() => undefined}
          />
        </DetailSection>
      </DetailPane>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('Delete Model')}
        desc={t('Are you sure you want to delete {{name}}?', {
          name: model.model_name,
        })}
        destructive
        confirmText={t('Delete')}
        handleConfirm={async () => {
          await handleDeleteModel(model.id, queryClient, props.onDeleted)
          setDeleteOpen(false)
        }}
      />
    </>
  )
}
