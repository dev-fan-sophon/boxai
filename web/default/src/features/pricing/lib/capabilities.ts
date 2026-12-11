import type { PricingModel } from '../types'

/**
 * The capabilities a buyer compares models by. Each is read from the
 * model's capability list or its input/output modalities.
 */
export const MODEL_FEATURES = [
  'vision',
  'tools',
  'reasoning',
  'audio_input',
  'video_input',
  'image_generation',
  'video_generation',
  'audio_generation',
] as const

export type ModelFeature = (typeof MODEL_FEATURES)[number]

export const MODEL_FEATURE_LABEL_KEYS: Record<ModelFeature, string> = {
  vision: 'Vision',
  tools: 'Tools',
  reasoning: 'Reasoning',
  audio_input: 'Audio input',
  video_input: 'Video input',
  image_generation: 'Image generation',
  video_generation: 'Video generation',
  audio_generation: 'Audio generation',
}

function normalized(items: readonly string[] | undefined): Set<string> {
  return new Set((items ?? []).map((item) => item.trim().toLowerCase()))
}

/** Features of a model, in `MODEL_FEATURES` order. */
export function getModelFeatures(model: PricingModel): ModelFeature[] {
  const capabilities = normalized(model.capabilities)
  const input = normalized(model.input_modalities)
  const output = normalized(model.output_modalities)
  const has: Record<ModelFeature, boolean> = {
    vision: capabilities.has('vision') || input.has('image'),
    tools: capabilities.has('tools') || capabilities.has('function_calling'),
    reasoning:
      capabilities.has('reasoning') ||
      model.supported_reasoning === true ||
      (model.reasoning_efforts?.length ?? 0) > 0,
    audio_input: input.has('audio'),
    video_input: input.has('video'),
    image_generation:
      output.has('image') ||
      capabilities.has('image_generation') ||
      capabilities.has('image_editing'),
    video_generation:
      output.has('video') ||
      capabilities.has('video_generation') ||
      capabilities.has('image_to_video'),
    audio_generation:
      output.has('audio') ||
      capabilities.has('speech_synthesis') ||
      capabilities.has('sound_generation') ||
      capabilities.has('music_generation'),
  }
  return MODEL_FEATURES.filter((feature) => has[feature])
}
