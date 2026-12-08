import type {
  MonitorSeriesPoint,
  MonitorStatus,
  MonitorWindow,
} from '@/features/monitor/types'

/** A model's health as measured by the relay monitor on real traffic. */
export type ModelHealth = {
  model_name: string
  requests: number
  /** Request availability in percent; null without eligible requests. */
  availability: number | null
  /** Non-stream request latency percentiles; 0 without samples. */
  latency_p50_ms: number
  latency_p95_ms: number
  /** Stream time-to-first-token p95; 0 without samples. */
  ttft_p95_ms: number
  status: MonitorStatus
  series: MonitorSeriesPoint[]
}

export type ModelHealthSummary = {
  window: MonitorWindow
  /** Totals across the listed models. */
  global: ModelHealth
  /** Models with traffic in the window, busiest first. */
  models: ModelHealth[]
}
