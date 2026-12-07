import type { RouteGroupDraft, RouteMember, RouteTier } from '../types'

/** Where a member sits in the tier layout. */
export type MemberPosition = {
  tier: number
  index: number
}

/**
 * Moves the member with channelId to `to`. Indexes refer to the target tier
 * as it looks after the member was removed, so dropping onto the gap the
 * member left keeps it in place. Empty tiers are kept so an editor can still
 * drop into them; validation reports them on save.
 */
export function moveMember(
  tiers: RouteTier[],
  channelId: number,
  to: MemberPosition
): RouteTier[] {
  let moving: RouteMember | undefined
  const without = tiers.map((tier) => ({
    members: tier.members.filter((member) => {
      if (member.channel_id !== channelId) return true
      moving = member
      return false
    }),
  }))
  if (!moving || to.tier < 0 || to.tier >= without.length) return tiers
  const target = without[to.tier].members
  const index = Math.max(0, Math.min(to.index, target.length))
  target.splice(index, 0, moving)
  return without
}

export function addMember(
  tiers: RouteTier[],
  tier: number,
  channelId: number
): RouteTier[] {
  if (tiers.some((t) => t.members.some((m) => m.channel_id === channelId))) {
    return tiers
  }
  return tiers.map((t, index) =>
    index === tier
      ? { members: [...t.members, { channel_id: channelId, weight: 100 }] }
      : t
  )
}

export function removeMember(
  tiers: RouteTier[],
  channelId: number
): RouteTier[] {
  return tiers.map((tier) => ({
    members: tier.members.filter((member) => member.channel_id !== channelId),
  }))
}

export function updateMember(
  tiers: RouteTier[],
  channelId: number,
  patch: Partial<RouteMember>
): RouteTier[] {
  return tiers.map((tier) => ({
    members: tier.members.map((member) =>
      member.channel_id === channelId ? { ...member, ...patch } : member
    ),
  }))
}

/**
 * Removes a tier and keeps its members: they join the previous tier, or the
 * next one when the first tier is removed. The last tier cannot be removed.
 */
export function removeTier(tiers: RouteTier[], tier: number): RouteTier[] {
  if (tiers.length <= 1 || tier < 0 || tier >= tiers.length) return tiers
  const into = tier === 0 ? 1 : tier - 1
  return tiers
    .map((existing, index) =>
      index === into
        ? { members: [...existing.members, ...tiers[tier].members] }
        : existing
    )
    .filter((_, index) => index !== tier)
}

/** Parses "0, 2-3" into sorted unique key indexes; invalid parts are skipped. */
export function parseKeyIndexes(text: string): number[] {
  const indexes = new Set<number>()
  for (const part of text.split(',')) {
    const range = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!range) continue
    const start = Number(range[1])
    const end = range[2] === undefined ? start : Number(range[2])
    for (let i = start; i <= Math.min(end, start + 1000); i++) indexes.add(i)
  }
  return [...indexes].sort((a, b) => a - b)
}

function memberMap(draft: RouteGroupDraft) {
  const members = new Map<number, { tier: number; member: RouteMember }>()
  draft.tiers.forEach((tier, tierIndex) =>
    tier.members.forEach((member) =>
      members.set(member.channel_id, { tier: tierIndex, member })
    )
  )
  return members
}

/** One human-readable change between two versions of a route group. */
export type RouteGroupChange = {
  key: string
  values: Record<string, string | number>
}

/** Lists what changes between the saved group and the draft, for review. */
export function diffRouteGroups(
  before: RouteGroupDraft | null,
  after: RouteGroupDraft
): RouteGroupChange[] {
  if (!before) return [{ key: 'New route group', values: {} }]
  const changes: RouteGroupChange[] = []
  if (before.name !== after.name) {
    changes.push({
      key: 'Name: {{from}} → {{to}}',
      values: { from: before.name, to: after.name },
    })
  }
  if (before.enabled !== after.enabled) {
    changes.push({ key: after.enabled ? 'Enabled' : 'Disabled', values: {} })
  }
  if (
    before.first_token_timeout_seconds !== after.first_token_timeout_seconds
  ) {
    changes.push({
      key: 'First token timeout: {{from}}s → {{to}}s',
      values: {
        from: before.first_token_timeout_seconds,
        to: after.first_token_timeout_seconds,
      },
    })
  }
  for (const model of after.models.filter((m) => !before.models.includes(m))) {
    changes.push({ key: 'Model added: {{model}}', values: { model } })
  }
  for (const model of before.models.filter((m) => !after.models.includes(m))) {
    changes.push({ key: 'Model removed: {{model}}', values: { model } })
  }
  const old = memberMap(before)
  const next = memberMap(after)
  for (const [id, entry] of next) {
    const previous = old.get(id)
    if (!previous) {
      changes.push({
        key: 'Channel #{{id}} added to tier {{tier}}',
        values: { id, tier: entry.tier + 1 },
      })
      continue
    }
    if (previous.tier !== entry.tier) {
      changes.push({
        key: 'Channel #{{id}} moved from tier {{from}} to tier {{to}}',
        values: { id, from: previous.tier + 1, to: entry.tier + 1 },
      })
    }
    if (previous.member.weight !== entry.member.weight) {
      changes.push({
        key: 'Channel #{{id}} weight: {{from}} → {{to}}',
        values: { id, from: previous.member.weight, to: entry.member.weight },
      })
    }
    const oldKeys = (previous.member.key_indexes ?? []).join(',')
    const newKeys = (entry.member.key_indexes ?? []).join(',')
    if (oldKeys !== newKeys) {
      changes.push({
        key: 'Channel #{{id}} keys: {{from}} → {{to}}',
        values: { id, from: oldKeys || '*', to: newKeys || '*' },
      })
    }
  }
  for (const [id, entry] of old) {
    if (!next.has(id)) {
      changes.push({
        key: 'Channel #{{id}} removed from tier {{tier}}',
        values: { id, tier: entry.tier + 1 },
      })
    }
  }
  if (before.tiers.length !== after.tiers.length) {
    changes.push({
      key: 'Tiers: {{from}} → {{to}}',
      values: { from: before.tiers.length, to: after.tiers.length },
    })
  }
  return changes
}
