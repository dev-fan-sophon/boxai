import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { GroupBadge } from '@/components/group-badge'
import { AlertTriangle, CheckCircle2, Power, Trash2 } from '@/components/icons'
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
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { getModelOfficialPricing, getModels, getVendors } from '../api'
import { getBillingModeLabels, getModelStatusConfig } from '../constants'
import {
  handleDeleteModel,
  handleToggleModelStatus,
  missingModelChecks,
  modelsQueryKeys,
  summarizeOfficialPrice,
  vendorsQueryKeys,
  type ModelCheck,
} from '../lib'
import type { Model, Vendor } from '../types'
import { ModelEditor } from './drawers/model-editor'
import { ModelPriceSection } from './model-price-section'
import { OfficialPriceSection } from './official-price-section'

const route = getRouteApi('/_authenticated/models/$section')
const PAGE_SIZE = 100

type Filter = 'all' | 'unpriced' | 'unrouted' | 'incomplete' | 'disabled'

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

  // Old pricing links name the model; resolve the name to its ID once loaded.
  const modelName = search.model
  const loadedModels = modelsQuery.data
  useEffect(() => {
    if (!modelName || !loadedModels) return
    const match = loadedModels.find((model) => model.model_name === modelName)
    if (!match) {
      // Leave the unknown name in the filter so the admin sees no match.
      setQuery(modelName)
    }
    void navigate({
      replace: true,
      search: (previous) => ({
        ...previous,
        model: undefined,
        id: match?.id ?? previous.id,
      }),
    })
  }, [modelName, loadedModels, navigate])

  const needle = query.trim().toLowerCase()
  const counts = {
    all: 0,
    unpriced: 0,
    unrouted: 0,
    incomplete: 0,
    disabled: 0,
  }
  const isUnrouted = (model: Model) =>
    model.status === 1 && !routes.get(model.model_name)?.route
  // The official price is loaded per model, so the list checks the rest.
  const isIncomplete = (model: Model) =>
    missingModelChecks(model, Boolean(routes.get(model.model_name)?.route))
      .length > 0
  const visible = models.filter((model) => {
    if (needle && !model.model_name.toLowerCase().includes(needle)) {
      return false
    }
    counts.all++
    if (!model.billing_mode) counts.unpriced++
    if (isUnrouted(model)) counts.unrouted++
    if (isIncomplete(model)) counts.incomplete++
    if (model.status !== 1) counts.disabled++
    if (filter === 'unpriced') return !model.billing_mode
    if (filter === 'unrouted') return isUnrouted(model)
    if (filter === 'incomplete') return isIncomplete(model)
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
            {!model.billing_mode && (
              <span className='text-warning'>{t('Unpriced')}</span>
            )}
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
              <div className='-mx-3 overflow-x-auto px-3'>
                <SegmentedControl<Filter>
                  size='sm'
                  aria-label={t('Filter models')}
                  value={filter}
                  onValueChange={setFilter}
                  options={[
                    { value: 'all', label: `${t('All')} ${counts.all}` },
                    {
                      value: 'unpriced',
                      label: `${t('Unpriced')} ${counts.unpriced}`,
                    },
                    {
                      value: 'unrouted',
                      label: `${t('No route')} ${counts.unrouted}`,
                    },
                    {
                      value: 'incomplete',
                      label: `${t('Incomplete')} ${counts.incomplete}`,
                    },
                    {
                      value: 'disabled',
                      label: `${t('Disabled')} ${counts.disabled}`,
                    },
                  ]}
                />
              </div>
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
  const isRoot = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const officialQuery = useQuery({
    queryKey: modelsQueryKeys.officialPricing(model.id),
    queryFn: () => getModelOfficialPricing(model.id),
  })
  const officialReference = officialQuery.data?.data?.reference ?? null
  const officialSummary = useMemo(
    () =>
      officialReference ? summarizeOfficialPrice(officialReference) : null,
    [officialReference]
  )
  const routeRow = props.route
  const missing = missingModelChecks(
    model,
    Boolean(routeRow?.route),
    officialQuery.isSuccess ? officialReference !== null : undefined
  )
  const checkLabels: Record<ModelCheck, string> = {
    price: t('Price'),
    route: t('Route'),
    capabilities: t('Capabilities'),
    context_length: t('Context length'),
    official_price: t('Official price'),
  }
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
          { id: 'price', title: t('Price') },
          { id: 'official-price', title: t('Official price') },
          { id: 'route', title: t('Route') },
          { id: 'metadata', title: t('Metadata') },
        ]}
      >
        <DetailSection id='overview' title={t('Overview')}>
          <dl className='grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2'>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('Billing mode')}
              </dt>
              <dd className={model.billing_mode ? undefined : 'text-warning'}>
                {getBillingModeLabels(t)[model.billing_mode ?? '']}
              </dd>
            </div>
            <div className='sm:col-span-2'>
              <dt className='text-muted-foreground mb-1 text-xs'>
                {t('Completeness')}
              </dt>
              <dd>
                <ul className='flex flex-wrap gap-x-4 gap-y-1.5 text-sm'>
                  {(Object.keys(checkLabels) as ModelCheck[]).map((check) => {
                    const failed = missing.includes(check)
                    return (
                      <li
                        key={check}
                        className={
                          failed
                            ? 'text-warning flex items-center gap-1.5'
                            : 'flex items-center gap-1.5'
                        }
                      >
                        {failed ? (
                          <AlertTriangle
                            aria-hidden='true'
                            className='size-4'
                          />
                        ) : (
                          <CheckCircle2
                            aria-hidden='true'
                            className='text-success size-4'
                          />
                        )}
                        <span>
                          {checkLabels[check]}
                          <span className='sr-only'>
                            {failed ? ` (${t('Missing')})` : ''}
                          </span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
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
          </dl>
        </DetailSection>

        <ModelPriceSection
          model={model}
          official={officialSummary}
          canEdit={isRoot}
        />

        <OfficialPriceSection
          model={model}
          reference={officialReference}
          source={officialQuery.data?.data?.source ?? ''}
          loading={officialQuery.isLoading}
          canEdit={isRoot}
        />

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
              {t(
                'This model has no route, so its requests fail. Configure one in model routing.'
              )}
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
