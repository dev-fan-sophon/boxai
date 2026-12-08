import { BATCH_COUNTS, MAX_BATCH_COUNT } from './batch-plan'
import {
  resolveImageOptions,
  type ImageModelCapabilities,
  type ImageOptionSettings,
} from './image-capabilities'

/**
 * Playground image generation uses one OpenAI Images API request shape for
 * every allowed model (GPT Image, Grok Imagine, Seedream and Gemini image
 * models):
 *
 *   { model, prompt, n, group, image?, images?, mask?, …family options }
 *
 * The family options come from the model's capabilities: GPT Image sends
 * size/quality/background/output_format, Grok sends aspect_ratio/resolution/
 * quality, Gemini sends aspect_ratio/resolution. The gateway translates the
 * body for each provider (xAI Images, Gemini generateContent / chat).
 */

/** Canonical default model id when auto-picking. */
export const PLAYGROUND_IMAGE_MODEL = 'gpt-image-2' as const

export const GPT_IMAGE_SIZES = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  'auto',
] as const

/**
 * Official GPT Image / gpt-image-2 quality enum (not DALL·E standard/hd).
 * Offered when the model's capabilities are unknown.
 */
export const GPT_IMAGE_QUALITIES = ['auto', 'low', 'medium', 'high'] as const

/**
 * Every quality a stored setting may keep. Higher tiers (GPT Image 2.5) and
 * the Nano Banana thinking levels are only offered and sent when the model's
 * capabilities list them.
 */
export const IMAGE_QUALITY_VALUES = [
  ...GPT_IMAGE_QUALITIES,
  'xhigh',
  'max',
  'minimal',
] as const

/** Images per prompt. The studio fans these out as one request per image. */
export const GPT_IMAGE_COUNTS = BATCH_COUNTS

export type GptImageSize = (typeof GPT_IMAGE_SIZES)[number]
export type GptImageQuality = (typeof IMAGE_QUALITY_VALUES)[number]

export const DEFAULT_IMAGE_SIZE: GptImageSize = '1024x1024'
export const DEFAULT_IMAGE_QUALITY: GptImageQuality = 'auto'
export const DEFAULT_IMAGE_COUNT = 1
export const MAX_IMAGE_COUNT = MAX_BATCH_COUNT

const GPT_IMAGE_SIZE_SET = new Set<string>(GPT_IMAGE_SIZES)
const GPT_IMAGE_QUALITY_SET = new Set<string>(GPT_IMAGE_QUALITIES)
const IMAGE_QUALITY_SET = new Set<string>(IMAGE_QUALITY_VALUES)

/** Older localStorage values → GPT Image enums (silent clamp only). */
const LEGACY_QUALITY_MAP: Record<string, GptImageQuality> = {
  standard: 'medium',
  hd: 'high',
  normal: 'medium',
  default: 'auto',
}

const LEGACY_SIZE_MAP: Record<string, GptImageSize> = {
  '256x256': '1024x1024',
  '512x512': '1024x1024',
  '1024x1792': '1024x1536',
  '1792x1024': '1536x1024',
  '1024×1024': '1024x1024',
  '1536×1024': '1536x1024',
  '1024×1536': '1024x1536',
}

export type ImageGenerationSettingsInput = {
  imageCount?: unknown
  imageSize?: unknown
  imageQuality?: unknown
  imageAspectRatio?: unknown
  imageResolution?: unknown
  imageBackground?: unknown
  imageOutputFormat?: unknown
  imageSeed?: unknown
  imageNegativePrompt?: unknown
}

export type NormalizedImageGenerationSettings = {
  imageCount: number
  imageSize: GptImageSize
  imageQuality: GptImageQuality
}

/** OpenAI Images API body used by playground for every image model. */
export type ImageGenerationRequestBody = {
  model: string
  group: string
  prompt: string
  n: number
  size?: string
  quality?: string
  aspect_ratio?: string
  resolution?: string
  background?: string
  output_format?: string
  seed?: number
  negative_prompt?: string
  image?: string
  images?: string[]
  mask?: string
}

export type ImageModelMetadata = {
  supported_endpoint_types?: string[]
  output_modalities?: string[]
  integrations?: Array<{
    profile_id: string
    verified?: boolean
    source?: string
  }>
  tags?: string
}

export function bareModelId(model: string): string {
  const name = model.trim().toLowerCase()
  if (!name) return ''
  return name.includes('/') ? (name.split('/').pop() ?? name) : name
}

/** gpt-image-2, gpt-image-2-mini, gpt-image-2.5-sunburst, … */
function isGptImage2Id(bare: string): boolean {
  return (
    bare === 'gpt-image-2' ||
    bare.startsWith('gpt-image-2-') ||
    bare === 'gpt-image-2.5' ||
    bare.startsWith('gpt-image-2.5-') ||
    bare === 'gpt-image-2.6-flare' ||
    bare === 'gpt-image-2.6-sunburst'
  )
}

function isGrokImagineImageId(bare: string): boolean {
  // grok-imagine-image, grok-imagine-image-pro, grok-2-image-1212, …
  return (
    bare === 'grok-imagine-image' ||
    bare.startsWith('grok-imagine-image-') ||
    bare.startsWith('grok-2-image')
  )
}

/** Gemini native image models (gemini-3-pro-image, nano-banana, …). */
export function isGeminiImageModel(model: string): boolean {
  const bare = bareModelId(model)
  return (
    (bare.startsWith('gemini-') &&
      (bare.includes('-image') || bare.includes('nano-banana'))) ||
    bare.startsWith('nano-banana')
  )
}

/** Rolldek's Seedream image tier (seedream-5.0 and later). */
export function isSeedreamImageModel(model: string): boolean {
  return bareModelId(model).startsWith('seedream-')
}

function hasImageEndpoint(endpoints: string[]): boolean {
  return endpoints.some((raw) => {
    const item = raw.toLowerCase()
    return (
      item === 'openai-image' ||
      item === 'image' ||
      item === 'images' ||
      item.includes('image-generation') ||
      item.includes('/images')
    )
  })
}

function isKnownImageModelName(bare: string): boolean {
  if (!bare) return false
  if (
    /video|sora|veo|kling|runway|seedance|hailuo|vidu|luma|pixverse|tts|whisper|scribe|music|sfx/.test(
      bare
    )
  ) {
    return false
  }
  return (
    isGptImage2Id(bare) ||
    isGrokImagineImageId(bare) ||
    isGeminiImageModel(bare) ||
    isSeedreamImageModel(bare) ||
    bare.startsWith('gpt-image-') ||
    bare.startsWith('chatgpt-image') ||
    bare.startsWith('dall-e-') ||
    bare.startsWith('doubao-seedream-') ||
    bare.startsWith('qwen-image') ||
    bare.startsWith('flux') ||
    bare.startsWith('imagen') ||
    bare.startsWith('recraft') ||
    bare.startsWith('ideogram') ||
    bare.startsWith('midjourney') ||
    bare.startsWith('mj-') ||
    bare.startsWith('sdxl') ||
    bare.startsWith('sd3') ||
    bare.startsWith('stable-diffusion') ||
    bare.startsWith('hidream') ||
    bare.startsWith('kolors') ||
    bare.startsWith('hunyuan-image') ||
    bare.startsWith('wanx')
  )
}

/**
 * Reports whether a model can run in Image Studio.
 * Trusts backend capabilities/endpoints/output_modalities/integrations first,
 * falling back to known image family names when metadata is absent.
 */
export function isPlaygroundImageModel(
  model: string,
  metadata?: ImageModelMetadata | null
): boolean {
  const bare = bareModelId(model)
  if (!bare) return false

  if (metadata) {
    const profiles = new Set(
      (metadata.integrations ?? [])
        .filter(
          (integration) =>
            integration.verified && integration.source === 'explicit'
        )
        .map((integration) => integration.profile_id)
    )
    if (profiles.has('openai.images.generate')) return true
    if (
      profiles.has('openai.chat_completions') ||
      profiles.has('openai.video.create') ||
      profiles.has('openai.audio.speech')
    ) {
      return isGeminiImageModel(bare)
    }

    const outputs = metadata.output_modalities ?? []
    const endpoints = metadata.supported_endpoint_types ?? []
    const tags = metadata.tags?.toLowerCase() ?? ''
    if (
      outputs.includes('image') ||
      hasImageEndpoint(endpoints) ||
      /\boutput:image\b/.test(tags)
    ) {
      return true
    }
    if (outputs.includes('video') || outputs.includes('audio')) {
      return false
    }
  }

  return isKnownImageModelName(bare)
}

/** Shown when a non-image model is selected on the image path. */
export const UNSUPPORTED_IMAGE_MODEL_MESSAGE =
  'Select an image generation model and try again.'

const PIXEL_SIZE_PATTERN = /^\d{3,4}x\d{3,4}$/

export function normalizeImageSize(value: unknown): GptImageSize {
  if (typeof value !== 'string') return DEFAULT_IMAGE_SIZE
  const trimmed = value.trim()
  if (!trimmed) return DEFAULT_IMAGE_SIZE
  const mapped =
    LEGACY_SIZE_MAP[trimmed] ?? LEGACY_SIZE_MAP[trimmed.toLowerCase()]
  if (mapped) return mapped
  const ascii = trimmed.replaceAll('×', 'x').toLowerCase()
  if (GPT_IMAGE_SIZE_SET.has(ascii)) return ascii as GptImageSize
  // Larger GPT Image 2 presets (2K/4K) come from the model capabilities.
  if (PIXEL_SIZE_PATTERN.test(ascii)) return ascii as GptImageSize
  return DEFAULT_IMAGE_SIZE
}

export function normalizeImageQuality(value: unknown): GptImageQuality {
  if (typeof value !== 'string') return DEFAULT_IMAGE_QUALITY
  const key = value.trim().toLowerCase()
  if (!key) return DEFAULT_IMAGE_QUALITY
  if (LEGACY_QUALITY_MAP[key]) return LEGACY_QUALITY_MAP[key]
  if (IMAGE_QUALITY_SET.has(key)) return key as GptImageQuality
  return DEFAULT_IMAGE_QUALITY
}

/**
 * Quality sent without a capability contract: higher tiers (xhigh, max) are
 * only sent when the model's capabilities list them.
 */
export function legacyGptImageQuality(
  quality: GptImageQuality
): GptImageQuality {
  return GPT_IMAGE_QUALITY_SET.has(quality) ? quality : DEFAULT_IMAGE_QUALITY
}

export function normalizeImageCount(value: unknown): number {
  let n = Number.NaN
  if (typeof value === 'number') {
    n = value
  } else if (typeof value === 'string') {
    n = Number(value)
  }
  if (!Number.isFinite(n)) return DEFAULT_IMAGE_COUNT
  return Math.min(MAX_IMAGE_COUNT, Math.max(1, Math.round(n)))
}

export function normalizeImageGenerationSettings(
  input: ImageGenerationSettingsInput
): NormalizedImageGenerationSettings {
  return {
    imageCount: normalizeImageCount(input.imageCount),
    imageSize: normalizeImageSize(input.imageSize),
    imageQuality: normalizeImageQuality(input.imageQuality),
  }
}

/**
 * Build the JSON body for `/pg/images/generations` or edits.
 */
export function buildImageGenerationRequestBody(input: {
  model: string
  group: string
  prompt: string
  settings: ImageGenerationSettingsInput
  referenceImage?: string | null
  referenceImages?: Array<string | null | undefined>
  /** Model contract; when absent only the legacy GPT fields are sent. */
  capabilities?: ImageModelCapabilities | null
  metadata?: ImageModelMetadata | null
  /** PNG mask (data URL) for GPT Image inpainting of the first reference. */
  mask?: string | null
}): ImageGenerationRequestBody {
  const model = input.model.trim()
  if (!model) {
    throw new Error('model is required')
  }
  if (!input.capabilities && !isPlaygroundImageModel(model, input.metadata)) {
    throw new Error(UNSUPPORTED_IMAGE_MODEL_MESSAGE)
  }
  const prompt = input.prompt.trim()
  if (!prompt) {
    throw new Error('prompt is required')
  }

  const normalized = normalizeImageGenerationSettings(input.settings)
  // Keep catalog id (strip only vendor org prefix) for channel routing.
  const wireModel = bareModelId(model) || model
  const body: ImageGenerationRequestBody = {
    model: wireModel,
    group: input.group,
    prompt,
    // Never ask for more images per call than the model returns.
    n: Math.min(normalized.imageCount, input.capabilities?.maxN ?? Infinity),
  }
  if (input.capabilities) {
    Object.assign(
      body,
      familyRequestFields(
        input.capabilities,
        imageOptionSettings(input.settings, normalized)
      )
    )
  } else if (!isGeminiImageModel(model)) {
    body.size = normalized.imageSize
    body.quality = legacyGptImageQuality(normalized.imageQuality)
  }

  const references = [input.referenceImage, ...(input.referenceImages ?? [])]
    .map((item) => item?.trim())
    .filter((item): item is string => Boolean(item))
  const uniqueReferences = [...new Set(references)]
  if (uniqueReferences.length > 0) {
    if (!/^gpt-image-2\.6-(flare|sunburst)$/.test(model)) {
      body.image = uniqueReferences[0]
    }
    body.images = uniqueReferences
  }
  const mask = input.mask?.trim()
  if (mask && uniqueReferences.length > 0 && input.capabilities?.supportsMask) {
    body.mask = mask
  }
  if (
    input.capabilities?.supportsSeed &&
    typeof input.settings.imageSeed === 'number' &&
    Number.isInteger(input.settings.imageSeed) &&
    input.settings.imageSeed >= 0
  ) {
    body.seed = input.settings.imageSeed
  }
  const negativePrompt =
    typeof input.settings.imageNegativePrompt === 'string'
      ? input.settings.imageNegativePrompt.trim()
      : ''
  if (input.capabilities?.supportsNegativePrompt && negativePrompt) {
    body.negative_prompt = negativePrompt
  }

  return body
}

function imageOptionSettings(
  settings: ImageGenerationSettingsInput,
  normalized: NormalizedImageGenerationSettings
): ImageOptionSettings {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    imageSize: normalized.imageSize,
    imageQuality: normalized.imageQuality,
    imageAspectRatio: text(settings.imageAspectRatio),
    imageResolution: text(settings.imageResolution),
    imageBackground: text(settings.imageBackground),
    imageOutputFormat: text(settings.imageOutputFormat),
  }
}

/**
 * Only the fields the model family understands. Provider defaults (`auto`
 * quality, `auto` background) are omitted to keep requests minimal.
 */
function familyRequestFields(
  capabilities: ImageModelCapabilities,
  settings: ImageOptionSettings
): Partial<ImageGenerationRequestBody> {
  const options = resolveImageOptions(capabilities, settings)
  const fields: Partial<ImageGenerationRequestBody> = {}
  if (options.quality && options.quality !== 'auto') {
    fields.quality = options.quality
  }
  if (capabilities.sizeMode === 'pixels') {
    if (options.size) fields.size = options.size
    if (options.background && options.background !== 'auto') {
      fields.background = options.background
    }
    if (options.outputFormat) fields.output_format = options.outputFormat
    return fields
  }
  if (options.aspectRatio) fields.aspect_ratio = options.aspectRatio
  if (options.resolution) fields.resolution = options.resolution
  return fields
}

/** i18n key for a quality value; other capability values show as sent. */
export function imageQualityLabelKey(quality: string): string {
  switch (quality) {
    case 'minimal':
      return 'Minimal'
    case 'low':
      return 'Low'
    case 'medium':
      return 'Medium'
    case 'high':
      return 'High'
    case 'xhigh':
      return 'Extra high'
    case 'max':
      return 'Max'
    case 'auto':
    case '':
      return 'Auto'
    default:
      return quality
  }
}

export function imageSizeLabel(size: GptImageSize): string {
  if (size === 'auto') return 'Auto'
  if (size === '1024x1024') return '1:1 · 1024'
  if (size === '1536x1024') return '3:2 · 1536×1024'
  if (size === '1024x1536') return '2:3 · 1024×1536'
  return size
}
