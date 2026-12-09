import type { RouteMemberPreview } from '@/features/route-groups/types'

export type MonitorWindowName = '1h' | '24h' | '7d' | '30d'

export type MonitorStatus =
  | 'healthy'
  | 'degraded'
  | 'down'
  | 'no_traffic'
  | 'resting'
  | 'disabled'

export type SLOModelOverride = {
  availability_target?: number
  ttft_p95_target_ms?: number
  degraded_threshold?: number
}

export type SLOSetting = {
  availability_target: number
  ttft_p95_target_ms: number
  degraded_threshold: number
  model_overrides: Record<string, SLOModelOverride> | null
  incident_min_requests: number
  alert_email_enabled: boolean
}

export type SLOTargets = {
  availability_target: number
  ttft_p95_target_ms: number
  degraded_threshold: number
}

export type HealthStats = {
  requests: number
  successes: number
  excluded: number
  eligible: number
  attempts: number
  attempt_successes: number
  availability: number | null
  attempt_availability: number | null
  latency_p50_ms: number
  latency_p95_ms: number
  ttft_p95_ms: number
  error_budget_remaining: number
  failover_rate: number
  errors: Record<string, number>
  status: MonitorStatus
}

export type MonitorSeriesPoint = {
  ts: number
  requests: number
  availability: number | null
  latency_p95_ms: number
  status: MonitorStatus
}

export type MonitorIncident = {
  id: number
  scope_key: string
  kind: string
  model_name: string
  channel_id: number
  key_index: number
  severity: string
  status: 'open' | 'closed'
  opened_at: number
  closed_at: number
  last_value: number
  detail: string
}

export type MonitorWindow = {
  name: MonitorWindowName
  seconds: number
  bucket_seconds: number
}

export type MonitorModelSummary = {
  model_name: string
  targets: SLOTargets
  stats: HealthStats
  series: MonitorSeriesPoint[] | null
}

export type MonitorOverview = {
  window: MonitorWindow
  from: number
  to: number
  targets: SLOTargets
  global: HealthStats
  series: MonitorSeriesPoint[]
  models: MonitorModelSummary[]
  incidents: MonitorIncident[] | null
  dropped: number
}

export type MonitorKeyNode = {
  index: number
  status: MonitorStatus
  key_health: string
  resting_until?: number
  reason?: string
  traffic_share: number
  stats: HealthStats
}

export type MonitorChannelNode = {
  channel_id: number
  name: string
  type: number
  status: MonitorStatus
  groups: string[] | null
  traffic_share: number
  stats: HealthStats
  series: MonitorSeriesPoint[]
  keys: MonitorKeyNode[] | null
  /** Resolved route member, as the route preview shows it; absent outside a model route. */
  route?: RouteMemberPreview
}

export type MonitorTierNode = {
  tier: string
  priority: number
  /** The route tier that serves traffic now. */
  active: boolean
  traffic_share: number
  channels: MonitorChannelNode[]
}

export type MonitorModelDetail = {
  model_name: string
  window: MonitorWindow
  targets: SLOTargets
  stats: HealthStats
  series: MonitorSeriesPoint[]
  tiers: MonitorTierNode[] | null
  /** The model has an enabled model route; tiers are "T1", "T2", ... */
  routed: boolean
  incidents: MonitorIncident[] | null
}

export type RelayAttempt = {
  id: number
  created_at: number
  request_id: string
  model_name: string
  upstream_model: string
  user_group: string
  channel_id: number
  key_index: number
  attempt: number
  is_final: boolean
  success: boolean
  status_code: number
  error_class: string
  error_code: string
  latency_ms: number
  elapsed_ms: number
  ttft_ms: number
  is_stream: boolean
}

export type MonitorChannelSummary = {
  channel_id: number
  name: string
  type: number
  availability: number | null
  latency_p95_ms: number
  attempts: number
  status: MonitorStatus
  keys_alive: number
  keys_total: number
  sparkline: number[] | null
  quota?: KeyQuotaSummary
}

/** The lowest remaining upstream quota meter across a channel's keys. */
export type KeyQuotaSummary = {
  key_index: number
  meter: string
  used_percent: number
  remaining_percent: number
  resets_at?: number
  limited: boolean
}

export type MonitorChannelDetail = {
  window: MonitorWindow
  channel: MonitorChannelNode
  models: MonitorModelSummary[] | null
  recent_errors: RelayAttempt[] | null
  incidents: MonitorIncident[] | null
  /** Models whose enabled route lists the channel. */
  route_models: string[] | null
}

export type SLAReportRow = {
  model_name: string
  availability_target: number
  availability: number | null
  met: boolean
  insufficient_data: boolean
  requests: number
  eligible: number
  successes: number
  latency_p95_ms: number
  ttft_p95_ms: number
  downtime_minutes: number
  incidents: number
}

export type SLAReport = {
  month: string
  from: number
  to: number
  rows: SLAReportRow[]
}

export type MonitorErrorHours = 1 | 6 | 24

/** One (status_code, error_code) failure group; share is 0-1 of failures. */
export type MonitorErrorCode = {
  status_code: number
  error_code: string
  class: string
  excluded: boolean
  count: number
  share: number
}

export type MonitorErrorGroup = {
  model_name?: string
  channel_id?: number
  channel_name?: string
  user_id?: number
  username?: string
  failures: number
  share: number
}

export type MonitorErrorsReport = {
  hours: number
  from: number
  requests: number
  failures: number
  excluded: number
  errors_scanned: number
  error_row_cap: number
  error_codes: MonitorErrorCode[] | null
  models: MonitorErrorGroup[] | null
  channels: MonitorErrorGroup[] | null
  users: MonitorErrorGroup[] | null
}

export type MonitorStreamEvent = {
  type: 'incident_open' | 'incident_close' | 'status'
  model_name?: string
  from?: MonitorStatus
  to?: MonitorStatus
  incident?: MonitorIncident
}
