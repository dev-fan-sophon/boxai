import { z } from 'zod'

// ============================================================================
// Model Types
// ============================================================================

/**
 * Bound channel information
 */
interface BoundChannel {
  name: string
  type: number
}

/** `''` means the model has no price and cannot be sold. */
export type BillingMode = '' | 'per_token' | 'per_request' | 'tiered'

/**
 * What a model sells for. Token prices are USD per 1M tokens; the request
 * price is USD per call, or per second for video generation.
 */
export interface ModelPriceFields {
  billing_mode: BillingMode
  input_price: number | null
  output_price: number | null
  cache_read_price: number | null
  cache_write_price: number | null
  image_input_price: number | null
  audio_input_price: number | null
  audio_output_price: number | null
  request_price: number | null
  billing_expr: string
}

/** Body of `PUT /api/models/:id/pricing` (root only). */
export type ModelPricingRequest = ModelPriceFields & {
  /** JSON of an {@link OfficialPricingReference}; empty when none. */
  official_pricing: string
}

export interface OfficialPriceRate {
  category: string
  unit: string
  price: number
  variant?: string
  condition?: string
  context_min_exclusive?: number
  context_max_inclusive?: number
}

/** An official price; a manual override is stored as JSON of this shape. */
export interface OfficialPricingReference {
  currency?: string
  source_url?: string
  verified_at?: string
  notes?: string
  rates?: OfficialPriceRate[]
  provider?: string
  model_name?: string
  input_price?: number
  output_price?: number
  cache_read_price?: number
}

export type OfficialPricingSource = 'manual' | 'provider' | ''

export interface GetModelOfficialPricingResponse {
  success: boolean
  message?: string
  data?: {
    reference: OfficialPricingReference | null
    source: OfficialPricingSource
  }
}

/**
 * Model entity from API
 */
export interface Model extends ModelPriceFields {
  id: number
  model_name: string
  description?: string
  icon?: string
  tags?: string
  vendor_id?: number
  endpoints?: string
  display_name?: string
  context_length?: number
  max_input_tokens?: number
  max_output_tokens?: number
  knowledge_cutoff?: string
  release_date?: string
  last_updated?: string
  parameter_count?: string
  usage_notes?: string
  input_modalities?: string
  output_modalities?: string
  capabilities?: string
  supported_reasoning?: boolean
  reasoning_efforts?: string
  reasoning_options?: string
  temperature?: boolean
  attachment?: boolean
  open_weights?: boolean
  interleaved?: string
  integrations?: string
  status: number
  sync_official: number
  created_time: number
  updated_time: number
  /** JSON manual override of the official price; empty when none. */
  official_pricing?: string
  // Runtime fields
  bound_channels?: BoundChannel[]
  enable_groups?: string[]
}

/**
 * Vendor entity from API
 */
export interface Vendor {
  id: number
  name: string
  description?: string
  icon?: string
  status: number
  created_time: number
  updated_time: number
}

/**
 * Prefill group entity
 */
export interface PrefillGroup {
  id: number
  name: string
  type: 'model' | 'tag' | 'endpoint'
  items: string | string[]
  description?: string
}

// ============================================================================
// API Request/Response Types
// ============================================================================

/**
 * Get models list parameters
 */
export interface GetModelsParams {
  p?: number
  page_size?: number
  vendor?: string // vendor ID to filter by
  status?: string // filter by status
  sync_official?: string // filter by sync_official status
}

/**
 * Get models response
 */
export interface GetModelsResponse {
  success: boolean
  message?: string
  data?: {
    items: Model[]
    total: number
    page: number
    page_size: number
    vendor_counts?: Record<string, number>
  }
}

/**
 * Get model detail response
 */
export interface GetModelResponse {
  success: boolean
  message?: string
  data?: Model
}

/**
 * Model CRUD payload. Rich collection fields are JSON-encoded strings. Prices
 * are set through the pricing endpoint instead.
 */
export type ModelMutationRequest = Partial<
  Omit<Model, keyof ModelPriceFields | 'official_pricing'>
> & {
  model_name: string
  input_modalities?: string
  output_modalities?: string
  capabilities?: string
  reasoning_efforts?: string
  integrations?: string
}

/**
 * Get vendors response
 */
export interface GetVendorsResponse {
  success: boolean
  message?: string
  data?: {
    items: Vendor[]
    total: number
    page: number
    page_size: number
  }
}

/**
 * Sync diff data
 */
export interface SyncDiffData {
  missing?: Array<{
    model_name: string
    vendor?: string
    [key: string]: unknown
  }>
  conflicts?: Array<{
    model_name: string
    local?: Partial<Model>
    upstream?: Partial<Model>
    fields?: Array<{
      field: string
      local?: unknown
      upstream?: unknown
    }>
    [key: string]: unknown
  }>
}

export interface SyncOverwritePayload {
  model_name: string
  fields: string[]
}

/**
 * Sync upstream response
 */
export interface SyncUpstreamResponse {
  success: boolean
  message?: string
  data?: {
    created_models?: number
    updated_models?: number
    created_vendors?: number
    skipped_models?: string[]
  }
}

/**
 * Prefill groups response
 */
export interface PrefillGroupsResponse {
  success: boolean
  message?: string
  data?: PrefillGroup[]
}

// ============================================================================
// Form Data Types
// ============================================================================

/**
 * Vendor form schema
 */
export const vendorFormSchema = z.object({
  id: z.number().optional(),
  name: z.string().min(1, 'Vendor name is required'),
  description: z.string().default(''),
  icon: z.string().default(''),
  status: z.number().default(1),
})

/**
 * Prefill group form schema
 */
export const prefillGroupFormSchema = z.object({
  id: z.number().optional(),
  name: z.string().min(1, 'Group name is required'),
  description: z.string().optional(),
  type: z.enum(['model', 'tag', 'endpoint']),
  items: z.union([z.string(), z.array(z.string())]),
})

export type PrefillGroupFormValues = z.infer<typeof prefillGroupFormSchema>

// ============================================================================
// Utility Types
// ============================================================================

/**
 * Model status type
 */
export type ModelStatus = 0 | 1 // disabled, enabled

// usage-based, per-call

/**
 * Sync locale
 */
export type SyncLocale = 'zh' | 'en' | 'ja'

/**
 * Sync upstream source
 */
export type SyncSource = 'official' | 'config'

// ============================================================================
// Model Deployments Types
// ============================================================================

/**
 * Model tab type
 */
export type ModelTabCategory = 'metadata' | 'deployments'

/**
 * Deployment entity from API
 */
export interface Deployment {
  id: string | number
  container_name?: string
  deployment_name?: string
  name?: string
  status?: string
  provider?: string
  /**
   * Human readable string returned by backend, e.g. "2 hour 15 minutes"
   * or "completed".
   */
  time_remaining?: string
  /**
   * Remaining minutes (numeric) returned by backend.
   */
  compute_minutes_remaining?: number
  /**
   * Served minutes (numeric) returned by backend.
   */
  compute_minutes_served?: number
  /**
   * Completed percent (0-100) returned by backend.
   */
  completed_percent?: number
  hardware_info?: string | Record<string, unknown>
  hardware_name?: string
  brand_name?: string
  hardware_quantity?: number
  created_at?: string | number
  updated_at?: string | number
  [key: string]: unknown
}

/**
 * Deployment settings response
 */
export interface DeploymentSettingsResponse {
  success: boolean
  message?: string
  data?: {
    enabled?: boolean
    [key: string]: unknown
  }
}

/**
 * List deployments response
 */
export interface ListDeploymentsResponse {
  success: boolean
  message?: string
  data?: {
    items?: Deployment[]
    total?: number
    page?: number
    page_size?: number
    status_counts?: Record<string, number>
  }
}
