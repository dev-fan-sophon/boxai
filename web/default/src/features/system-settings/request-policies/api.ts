export type PolicyDecision = { action: string; reason: string; source: string }

// One routing decision recorded by the backend request policy state and
// written to log admin_info.request_policy.
export type PolicyEvent = {
  attempt: number
  channel_id?: number
  group?: string
  rule?: string
  status?: number
  error_code?: string
  error_source?: string
  elapsed_ms: number
  decision: PolicyDecision
  health?: string
}
