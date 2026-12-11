import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ArrowLeft } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { DetailEmpty, MasterDetail } from '@/components/master-detail'
import { Button } from '@/components/ui/button'
import { getMonitorChannelSummaries } from '@/features/monitor/api'
import {
  listModelRoutes,
  routeGroupQueryKeys,
} from '@/features/route-groups/api'

import { getChannels } from './api'
import { ChannelsPrimaryButtons } from './components/channels-primary-buttons'
import { UpstreamUpdateDialog } from './components/dialogs/upstream-update-dialog'
import { ChannelEditor } from './components/drawers/channel-editor'
import { ChannelDetail } from './components/workspace/channel-detail'
import {
  ChannelList,
  type ChannelListFilter,
} from './components/workspace/channel-list'
import { useChannelUpstreamUpdates } from './hooks/use-channel-upstream-updates'
import { channelsQueryKeys } from './lib'
import { routeMembershipsByChannel } from './lib/channel-routes'
import type { Channel } from './types'

const route = getRouteApi('/_authenticated/channels/')
const PAGE_SIZE = 100

/** Every channel, read page by page (the API caps a page at 100). */
async function getAllChannels(): Promise<Channel[]> {
  const all: Channel[] = []
  for (let page = 1; ; page++) {
    const response = await getChannels({ p: page, page_size: PAGE_SIZE })
    if (!response.success || !response.data) {
      throw new Error(response.message || 'Failed to load channels')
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

export function Channels() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [filter, setFilter] = useState<ChannelListFilter>('all')

  const channelsQuery = useQuery({
    queryKey: channelsQueryKeys.list({ all: true }),
    queryFn: getAllChannels,
  })
  const routesQuery = useQuery({
    queryKey: routeGroupQueryKeys.models(),
    queryFn: listModelRoutes,
  })
  const healthQuery = useQuery({
    queryKey: ['monitor', 'channel-summaries'],
    queryFn: getMonitorChannelSummaries,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })

  const channels = useMemo(
    () =>
      [...(channelsQuery.data ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    [channelsQuery.data]
  )
  const health = useMemo(
    () =>
      new Map((healthQuery.data ?? []).map((item) => [item.channel_id, item])),
    [healthQuery.data]
  )
  const routes = useMemo(
    () => routeMembershipsByChannel(routesQuery.data ?? []),
    [routesQuery.data]
  )

  const select = useCallback(
    (id: number | 'new' | undefined) =>
      void navigate({ search: (previous) => ({ ...previous, id }) }),
    [navigate]
  )
  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all })
  }, [queryClient])
  const upstream = useChannelUpstreamUpdates(refresh)

  const selected =
    typeof search.id === 'number'
      ? channels.find((channel) => channel.id === search.id)
      : undefined

  let detail
  if (search.id === 'new') {
    detail = (
      <div className='bg-card ring-border h-full overflow-y-auto rounded-2xl p-4 ring-1 sm:p-5'>
        <ChannelEditor
          currentRow={null}
          onSaved={() => {
            void refresh()
            void queryClient.invalidateQueries({
              queryKey: routeGroupQueryKeys.all,
            })
            select(undefined)
          }}
          onCancel={() => select(undefined)}
          onManageKeys={() => undefined}
        />
      </div>
    )
  } else if (selected) {
    detail = (
      <ChannelDetail
        key={selected.id}
        channel={selected}
        routes={routes.get(selected.id) ?? []}
        onSelect={select}
      />
    )
  } else {
    detail = (
      <DetailEmpty>
        {channelsQuery.isLoading
          ? t('Loading...')
          : t(
              'Select a channel to see its health, keys, routes and configuration.'
            )}
      </DetailEmpty>
    )
  }

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>
          <span className='flex min-w-0 items-center gap-2'>
            {search.id !== undefined && (
              <Button
                variant='ghost'
                size='icon-sm'
                className='lg:hidden'
                aria-label={t('All channels')}
                onClick={() => select(undefined)}
              >
                <ArrowLeft className='size-4' />
              </Button>
            )}
            <span className='truncate'>{t('Channels')}</span>
          </span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <ChannelsPrimaryButtons
            upstream={upstream}
            onCreate={() => select('new')}
          />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <MasterDetail
            showDetail={search.id !== undefined}
            list={
              <ChannelList
                channels={channels}
                loading={channelsQuery.isLoading}
                health={health}
                routes={routes}
                selectedId={search.id}
                onSelect={select}
                search={search.filter ?? ''}
                onSearchChange={(value) =>
                  void navigate({
                    search: (previous) => ({ ...previous, filter: value }),
                    replace: true,
                  })
                }
                filter={filter}
                onFilterChange={setFilter}
              />
            }
            detail={detail}
          />
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <UpstreamUpdateDialog
        open={upstream.showModal}
        addModels={upstream.addModels}
        removeModels={upstream.removeModels}
        preferredTab={upstream.preferredTab}
        confirmLoading={upstream.applyLoading}
        onConfirm={upstream.applyUpdates}
        onCancel={upstream.closeModal}
      />
    </>
  )
}
