import type { LanguageModelCallOptions } from 'ai'

// ----------------------------------------------------------------------------
// Pricing Types
// ----------------------------------------------------------------------------

export type ReasoningLevel = NonNullable<LanguageModelCallOptions['reasoning']>
export type ReasoningEffort =
  | Exclude<ReasoningLevel, 'provider-default'>
  | 'max'

type ReasoningOption = {
  type: string
  values?: string[]
  min?: number
  max?: number
}

export type PricingVendor = {
  id: number
  name: string
  icon?: string
  description?: string
}

/** How a model is billed. The backend never publishes an unpriced model. */
export type BillingMode = 'per_token' | 'per_request' | 'tiered'

/**
 * What a model sells for, in USD. Token prices are per 1M tokens; the request
 * price is per call, or per second for video generation. This is the same
 * shape the admin edits on the model, so every surface reads one set of
 * numbers.
 */
export type ModelPrice = {
  billing_mode: BillingMode
  input_price: number | null
  output_price: number | null
  cache_read_price: number | null
  cache_write_price: number | null
  image_input_price: number | null
  audio_input_price: number | null
  audio_output_price: number | null
  request_price: number | null
  /** Tiered pricing expression; empty unless billing_mode is 'tiered'. */
  billing_expr: string
}

export type OfficialPriceRate = {
  category: string
  unit: string
  price: number
  variant?: string
  condition?: string
  context_min_exclusive?: number
  context_max_inclusive?: number
}

/**
 * The provider's published price for the same model, in USD. Token prices
 * are per 1M tokens; request_price is per request_unit.
 */
export type OfficialPrice = {
  input_price?: number
  output_price?: number
  cache_read_price?: number
  cache_write_price?: number
  request_price?: number
  request_unit?: 'second' | 'image' | 'request'
  source_url?: string
  verified_at?: string
  /** Every published rate, including long-context and media rows. */
  rates?: OfficialPriceRate[]
}

export type PricingModel = ModelPrice & {
  id: number
  model_name: string
  description?: string
  icon?: string
  vendor_id?: number
  vendor_name?: string
  vendor_icon?: string
  vendor_description?: string
  official?: OfficialPrice
  /**
   * Percent cheaper than the official price, computed by the backend from
   * both prices (3 parts input to 1 part output for token models).
   */
  savings_percent?: number
  enable_groups: string[]
  tags?: string
  supported_endpoint_types?: string[]
  display_name?: string
  integrations?: ModelIntegration[]
  usage_notes?: string
  key?: string
  group_ratio?: Record<string, number>
  /**
   * Optional model metadata fields reserved for backend-provided catalog data.
   * Keep them data-driven; do not synthesize display values on the client.
   */
  context_length?: number
  max_input_tokens?: number
  max_output_tokens?: number
  knowledge_cutoff?: string
  release_date?: string
  last_updated?: string
  parameter_count?: string
  input_modalities?: Modality[]
  output_modalities?: Modality[]
  capabilities?: ModelCapability[]
  supported_reasoning?: boolean
  /** Native AI SDK reasoning levels explicitly supported by this model. */
  reasoning_efforts?: ReasoningEffort[]
  reasoning_options?: ReasoningOption[]
  temperature?: boolean
  attachment?: boolean
  open_weights?: boolean
  interleaved?: unknown
}

export type IntegrationProfile = {
  id: string
  endpoint_type: string
  protocol: string
  operation: string
  name_key: string
  method: string
  gateway_path_template: string
  auth_scheme: 'bearer' | 'x-api-key' | string
  content_type: string
  docs_slug: string
  sample_kind: string
  streaming: boolean
}

export type ModelIntegration = {
  profile_id: string
  groups: string[]
  verified: boolean
  source: 'explicit' | 'inferred'
}

/**
 * Input/output modalities supported by a model. `pdf` and `file` are both in
 * use: imported model metadata spells document input as `pdf`, while models
 * edited in the admin UI historically stored `file`.
 */
export type Modality =
  | 'text'
  | 'image'
  | 'audio'
  | 'video'
  | 'file'
  | 'pdf'
  | 'embedding'

/** Functional capabilities a model exposes. */
export type ModelCapability =
  | 'function_calling'
  | 'streaming'
  | 'vision'
  | 'json_mode'
  | 'structured_output'
  | 'reasoning'
  | 'tools'
  | 'system_prompt'
  | 'web_search'
  | 'code_interpreter'
  | 'caching'
  | 'embeddings'
  | 'image_generation'
  | 'image_editing'
  | 'video_generation'
  | 'image_to_video'
  | 'native_audio'
  | 'speech_synthesis'
  | 'transcription'
  | 'speech_to_speech'
  | 'sound_generation'
  | 'music_generation'
  | 'audio_isolation'
  | 'forced_alignment'
  | 'timestamps'

export type PricingData = {
  success: boolean
  message?: string
  data: PricingModel[]
  vendors: PricingVendor[]
  group_ratio: Record<string, number>
  usable_group: Record<string, string | { desc: string; ratio: number }>
  supported_endpoint: Record<string, { path?: string; method?: string }>
  integration_profiles?: IntegrationProfile[]
  auto_groups: string[]
  legacy_playground_catalog?: boolean
}
