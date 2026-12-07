export type RouteMember = {
  channel_id: number
  weight: number
  key_indexes?: number[]
}

export type RouteTier = {
  members: RouteMember[]
}

export type RouteGroup = {
  id: number
  name: string
  models: string[]
  tiers: RouteTier[]
  first_token_timeout_seconds: number
  enabled: boolean
  revision: number
  created_at?: number
  updated_at?: number
}

export type RouteGroupDraft = Omit<RouteGroup, 'created_at' | 'updated_at'>

export type RouteGroupRevision = {
  id: number
  route_group_id: number
  revision: number
  snapshot: string
  created_by: number
  created_at: number
}

export type RouteCandidate = {
  id: number
  name: string
  type: number
  status: number
  priority: number
  is_multi_key: boolean
  multi_key_size: number
}

export type RouteMemberPreview = {
  channel_id: number
  channel_name: string
  weight: number
  key_indexes?: number[]
  exists: boolean
  enabled: boolean
  rest_until?: number
  keys: { alive: number; total: number }
}

export type RouteTierPreview = {
  tier: number
  members: RouteMemberPreview[]
}

export type RouteGroupPreview = {
  problems: string[] | null
  tiers: RouteTierPreview[]
}

/** A live model with its route, or null while it follows channel priority. */
export type ModelRoute = {
  model: string
  route: RouteGroup | null
  channels: RouteCandidate[]
  missing_channel_ids: number[]
}
