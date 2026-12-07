import { describe, expect, it } from 'vitest'

import type { RouteGroupDraft, RouteTier } from '../types'
import {
  addMember,
  diffRouteGroups,
  moveMember,
  parseKeyIndexes,
  removeTier,
} from './tiers'

const tiers: RouteTier[] = [
  {
    members: [
      { channel_id: 1, weight: 100 },
      { channel_id: 2, weight: 50 },
    ],
  },
  { members: [{ channel_id: 3, weight: 10 }] },
]

const ids = (layout: RouteTier[]) =>
  layout.map((tier) => tier.members.map((member) => member.channel_id))

describe('moveMember', () => {
  it('moves a member into another tier at the drop index', () => {
    expect(ids(moveMember(tiers, 1, { tier: 1, index: 1 }))).toEqual([
      [2],
      [3, 1],
    ])
  })
  it('reorders within a tier', () => {
    expect(ids(moveMember(tiers, 2, { tier: 0, index: 0 }))).toEqual([
      [2, 1],
      [3],
    ])
  })
  it('keeps the emptied tier for later drops', () => {
    expect(ids(moveMember(tiers, 3, { tier: 0, index: 9 }))).toEqual([
      [1, 2, 3],
      [],
    ])
  })
  it('ignores unknown members and tiers', () => {
    expect(moveMember(tiers, 99, { tier: 0, index: 0 })).toBe(tiers)
    expect(moveMember(tiers, 1, { tier: 5, index: 0 })).toBe(tiers)
  })
})

describe('addMember', () => {
  it('never adds a channel twice', () => {
    expect(addMember(tiers, 1, 2)).toBe(tiers)
    expect(ids(addMember(tiers, 1, 4))).toEqual([
      [1, 2],
      [3, 4],
    ])
  })
})

describe('removeTier', () => {
  it('moves members of a removed tier into the previous one', () => {
    expect(ids(removeTier(tiers, 1))).toEqual([[1, 2, 3]])
  })
  it('moves members of the first tier into the next one', () => {
    expect(ids(removeTier(tiers, 0))).toEqual([[3, 1, 2]])
  })
  it('keeps the last tier', () => {
    const single = [tiers[0]]
    expect(removeTier(single, 0)).toBe(single)
  })
})

describe('parseKeyIndexes', () => {
  it('reads lists and ranges', () => {
    expect(parseKeyIndexes('3, 0-1, x, 1')).toEqual([0, 1, 3])
    expect(parseKeyIndexes('')).toEqual([])
  })
})

describe('diffRouteGroups', () => {
  const base: RouteGroupDraft = {
    id: 1,
    name: 'g',
    models: ['m1'],
    tiers,
    first_token_timeout_seconds: 0,
    enabled: true,
    revision: 1,
  }
  it('lists member moves, weights, models and settings', () => {
    const after: RouteGroupDraft = {
      ...base,
      models: ['m2'],
      first_token_timeout_seconds: 15,
      tiers: [
        { members: [{ channel_id: 1, weight: 80 }] },
        {
          members: [
            { channel_id: 3, weight: 10 },
            { channel_id: 2, weight: 50 },
          ],
        },
      ],
    }
    expect(diffRouteGroups(base, after).map((c) => c.values)).toEqual([
      { from: 0, to: 15 },
      { model: 'm2' },
      { model: 'm1' },
      { id: 1, from: 100, to: 80 },
      { id: 2, from: 1, to: 2 },
    ])
  })
  it('reports nothing for an unchanged group', () => {
    expect(diffRouteGroups(base, { ...base })).toEqual([])
  })
})
