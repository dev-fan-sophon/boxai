import type { MonitorChannelSummary } from '@/features/monitor/types'
import type { ModelRoute } from '@/features/route-groups/types'

import { CHANNEL_STATUS } from '../constants'
import type { Channel } from '../types'

/** One model route that lists a channel, and where the channel sits in it. */
export type ChannelRouteMembership = {
  model: string
  /** 1-based tier the channel is in. */
  tier: number
  tierCount: number
  weight: number
  /** The channel's share of its tier's weight, 0-1. */
  tierShare: number
  /** Other channels in the same tier. */
  peers: number
  enabled: boolean
}

/**
 * Indexes model routes by channel: for every channel, each route that lists
 * it with its tier and weight share, sorted by model name.
 */
export function routeMembershipsByChannel(
  routes: ModelRoute[]
): Map<number, ChannelRouteMembership[]> {
  const byChannel = new Map<number, ChannelRouteMembership[]>()
  for (const row of routes) {
    const route = row.route
    if (!route) continue
    route.tiers.forEach((tier, index) => {
      const total = tier.members.reduce(
        (sum, member) => sum + Math.max(member.weight, 0),
        0
      )
      for (const member of tier.members) {
        const list = byChannel.get(member.channel_id) ?? []
        list.push({
          model: row.model,
          tier: index + 1,
          tierCount: route.tiers.length,
          weight: member.weight,
          tierShare: total > 0 ? Math.max(member.weight, 0) / total : 0,
          peers: tier.members.length - 1,
          enabled: route.enabled,
        })
        byChannel.set(member.channel_id, list)
      }
    })
  }
  for (const list of byChannel.values()) {
    list.sort((a, b) => a.model.localeCompare(b.model))
  }
  return byChannel
}

/** Counts a channel's routes per tier, e.g. { 1: 5, 2: 3 }. */
export function countByTier(
  memberships: ChannelRouteMembership[]
): [number, number][] {
  const counts = new Map<number, number>()
  for (const membership of memberships) {
    counts.set(membership.tier, (counts.get(membership.tier) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => a[0] - b[0])
}

/**
 * A channel needs attention when it is enabled but unhealthy, has a key that
 * cannot serve, or serves no model route.
 */
export function channelNeedsAttention(
  channel: Channel,
  health: MonitorChannelSummary | undefined,
  routes: ChannelRouteMembership[]
): boolean {
  if (channel.status !== CHANNEL_STATUS.ENABLED) return false
  if (routes.length === 0) return true
  if (!health) return false
  return (
    health.status === 'down' ||
    health.status === 'degraded' ||
    health.status === 'resting' ||
    health.keys_alive < health.keys_total ||
    Boolean(health.quota?.limited)
  )
}
