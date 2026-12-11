// ----------------------------------------------------------------------------
// Chart series for the model performance section, built from the relay
// monitor's 24h health buckets.
// ----------------------------------------------------------------------------

export type LatencyTimePoint = {
  timestamp: string
  group: string
  ttft_ms: number
}

export type UptimeDayPoint = {
  date: string
  uptime_pct: number
  incidents: number
  outage_minutes: number
}
