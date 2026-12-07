export type SessionRecencyGroupId =
  | 'pinned'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'older'

export type SessionRecencyGroup<T> = {
  id: SessionRecencyGroupId
  labelKey: string
  items: T[]
}

const DAY_MS = 24 * 60 * 60 * 1000

const GROUP_META: ReadonlyArray<{
  id: SessionRecencyGroupId
  labelKey: string
}> = [
  { id: 'pinned', labelKey: 'Pinned' },
  { id: 'today', labelKey: 'Today' },
  { id: 'yesterday', labelKey: 'Yesterday' },
  { id: 'week', labelKey: 'Previous 7 days' },
  { id: 'older', labelKey: 'Older' },
]

export function groupSessionsByRecency<
  T extends { pinned?: boolean; updatedAt: number },
>(sessions: readonly T[], now: number = Date.now()): SessionRecencyGroup<T>[] {
  const ref = new Date(now)
  const todayStart = new Date(
    ref.getFullYear(),
    ref.getMonth(),
    ref.getDate()
  ).getTime()
  const yesterdayStart = todayStart - DAY_MS
  const weekStart = todayStart - 7 * DAY_MS

  const buckets: Record<SessionRecencyGroupId, T[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    week: [],
    older: [],
  }

  for (const session of sessions) {
    if (session.pinned) {
      buckets.pinned.push(session)
      continue
    }
    if (session.updatedAt >= todayStart) {
      buckets.today.push(session)
    } else if (session.updatedAt >= yesterdayStart) {
      buckets.yesterday.push(session)
    } else if (session.updatedAt >= weekStart) {
      buckets.week.push(session)
    } else {
      buckets.older.push(session)
    }
  }

  return GROUP_META.filter((group) => buckets[group.id].length > 0).map(
    (group) => ({
      id: group.id,
      labelKey: group.labelKey,
      items: buckets[group.id],
    })
  )
}
