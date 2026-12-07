import { describe, expect, it } from 'vitest'

import { groupSessionsByRecency } from './session-groups'

describe('groupSessionsByRecency', () => {
  it('groups pinned, today, yesterday, week, and older sessions and omits empty buckets', () => {
    const now = new Date(2026, 4, 15, 14, 0, 0).getTime()
    const todayStart = new Date(2026, 4, 15, 0, 0, 0).getTime()
    const day = 24 * 60 * 60 * 1000

    const items = [
      { id: 'old', pinned: false, updatedAt: todayStart - 10 * day },
      { id: 'pin-old', pinned: true, updatedAt: todayStart - 20 * day },
      { id: 'tod', pinned: false, updatedAt: todayStart + 60_000 },
      { id: 'yest', pinned: false, updatedAt: todayStart - 60_000 },
      { id: 'wk', pinned: false, updatedAt: todayStart - 4 * day },
    ]

    const groups = groupSessionsByRecency(items, now)
    expect(groups.map((g) => g.id)).toEqual([
      'pinned',
      'today',
      'yesterday',
      'week',
      'older',
    ])
    expect(groups.map((g) => g.labelKey)).toEqual([
      'Pinned',
      'Today',
      'Yesterday',
      'Previous 7 days',
      'Older',
    ])
    expect(groups[0].items.map((i) => i.id)).toEqual(['pin-old'])
    expect(groups[1].items.map((i) => i.id)).toEqual(['tod'])
    expect(groups[2].items.map((i) => i.id)).toEqual(['yest'])
    expect(groups[3].items.map((i) => i.id)).toEqual(['wk'])
    expect(groups[4].items.map((i) => i.id)).toEqual(['old'])
  })

  it('returns empty array when no sessions are provided', () => {
    expect(groupSessionsByRecency([], 1_700_000_000_000)).toEqual([])
  })
})
