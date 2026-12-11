import type { ModelRoute } from '../types'

/** Route members whose channel is disabled or no longer serves the model. */
export function unavailableMembers(row: ModelRoute): number[] {
  const live = new Set(row.channels.map((c) => c.id))
  return (row.route?.tiers ?? [])
    .flatMap((tier) => tier.members.map((m) => m.channel_id))
    .filter((id) => !live.has(id))
}

/**
 * A model needs attention when it has no enabled route, no live channel, a
 * serving channel left out of its route, or a member that cannot serve it.
 */
export function needsAttention(row: ModelRoute): boolean {
  return (
    !row.route ||
    !row.route.enabled ||
    row.channels.length === 0 ||
    row.missing_channel_ids.length > 0 ||
    unavailableMembers(row).length > 0
  )
}
