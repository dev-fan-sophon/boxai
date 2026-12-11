import { useTranslation } from 'react-i18next'

import { MasterList, MasterListItem } from '@/components/master-detail'
import { StatusBadge } from '@/components/status-badge'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { KeyQuotaChip } from '@/features/monitor/components/key-quota-chip'
import { MonitorStatusDot } from '@/features/monitor/components/monitor-status'
import { formatPercent } from '@/features/monitor/lib/monitor'
import type { MonitorChannelSummary } from '@/features/monitor/types'

import { CHANNEL_STATUS } from '../../constants'
import {
  channelNeedsAttention,
  countByTier,
  type ChannelRouteMembership,
} from '../../lib/channel-routes'
import { getChannelTypeLabel } from '../../lib/channel-utils'
import type { Channel } from '../../types'
import { ChannelTypeLogo } from '../drawers/channel-editor-shared'

export type ChannelListFilter = 'all' | 'attention' | 'disabled'

export function ChannelList(props: {
  channels: Channel[]
  loading: boolean
  health: Map<number, MonitorChannelSummary>
  routes: Map<number, ChannelRouteMembership[]>
  selectedId: number | 'new' | undefined
  onSelect: (id: number) => void
  search: string
  onSearchChange: (value: string) => void
  filter: ChannelListFilter
  onFilterChange: (value: ChannelListFilter) => void
}) {
  const { t } = useTranslation()
  const query = props.search.trim().toLowerCase()
  const counts = { all: 0, attention: 0, disabled: 0 }
  const visible = props.channels.filter((channel) => {
    const attention = channelNeedsAttention(
      channel,
      props.health.get(channel.id),
      props.routes.get(channel.id) ?? []
    )
    const disabled = channel.status !== CHANNEL_STATUS.ENABLED
    const matches =
      !query ||
      channel.name.toLowerCase().includes(query) ||
      String(channel.id) === query ||
      (channel.models ?? '').toLowerCase().includes(query)
    if (!matches) return false
    counts.all++
    if (attention) counts.attention++
    if (disabled) counts.disabled++
    if (props.filter === 'attention') return attention
    if (props.filter === 'disabled') return disabled
    return true
  })

  let items
  if (props.loading) {
    items = (
      <li className='text-muted-foreground p-4 text-sm'>{t('Loading...')}</li>
    )
  } else if (visible.length === 0) {
    items = (
      <li className='text-muted-foreground p-4 text-sm'>
        {t('No channels match')}
      </li>
    )
  } else {
    items = visible.map((channel) => (
      <ChannelListItem
        key={channel.id}
        channel={channel}
        health={props.health.get(channel.id)}
        routes={props.routes.get(channel.id) ?? []}
        selected={props.selectedId === channel.id}
        onSelect={() => props.onSelect(channel.id)}
      />
    ))
  }

  return (
    <MasterList
      toolbar={
        <>
          <Input
            placeholder={t('Search name, ID or model...')}
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
          />
          <SegmentedControl<ChannelListFilter>
            size='sm'
            aria-label={t('Filter channels')}
            value={props.filter}
            onValueChange={props.onFilterChange}
            options={[
              { value: 'all', label: `${t('All')} ${counts.all}` },
              {
                value: 'attention',
                label: `${t('Needs attention')} ${counts.attention}`,
              },
              {
                value: 'disabled',
                label: `${t('Disabled')} ${counts.disabled}`,
              },
            ]}
          />
        </>
      }
      footer={t('{{count}} channels', { count: props.channels.length })}
    >
      {items}
    </MasterList>
  )
}

function ChannelListItem(props: {
  channel: Channel
  health: MonitorChannelSummary | undefined
  routes: ChannelRouteMembership[]
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation()
  const channel = props.channel
  const health = props.health
  const tiers = countByTier(props.routes)
  const enabled = channel.status === CHANNEL_STATUS.ENABLED
  return (
    <MasterListItem selected={props.selected} onSelect={props.onSelect}>
      <div className='flex min-w-0 items-center gap-2'>
        {health ? (
          <MonitorStatusDot status={health.status} className='size-2' />
        ) : (
          <span className='bg-muted-foreground/40 size-2 shrink-0 rounded-full' />
        )}
        <ChannelTypeLogo type={channel.type} size={16} />
        <span
          className={
            enabled
              ? 'min-w-0 flex-1 truncate text-sm font-medium'
              : 'text-muted-foreground min-w-0 flex-1 truncate text-sm font-medium line-through'
          }
        >
          {channel.name}
        </span>
        <span className='text-muted-foreground font-mono text-xs'>
          #{channel.id}
        </span>
      </div>
      <div className='text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ps-4 text-xs'>
        <span className='truncate'>{t(getChannelTypeLabel(channel.type))}</span>
        {health && health.attempts > 0 && (
          <span className='tabular-nums'>
            {formatPercent(health.availability, 1)}
          </span>
        )}
        {health && health.keys_total > 1 && (
          <StatusBadge
            label={`${t('Keys')} ${health.keys_alive}/${health.keys_total}`}
            variant={
              health.keys_alive === health.keys_total ? 'neutral' : 'warning'
            }
            size='sm'
            copyable={false}
          />
        )}
        <KeyQuotaChip summary={health?.quota} />
        {tiers.length === 0 ? (
          <span className={enabled ? 'text-warning' : ''}>{t('No route')}</span>
        ) : (
          <span className='tabular-nums'>
            {tiers.map(([tier, count]) => `T${tier}×${count}`).join(' · ')}
          </span>
        )}
      </div>
    </MasterListItem>
  )
}
