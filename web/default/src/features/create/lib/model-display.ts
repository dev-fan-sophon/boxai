import {
  getAudioKind,
  type AudioKind,
} from '@/features/playground/lib/studio/model-modality'
import type { PricingModel } from '@/features/pricing/types'

import type { CreateTool } from '../constants'

const ACRONYM_MAP: Record<string, string> = {
  gpt: 'GPT',
  tts: 'TTS',
  stt: 'STT',
  hd: 'HD',
  pro: 'Pro',
  max: 'Max',
  mini: 'Mini',
  fast: 'Fast',
  lite: 'Lite',
  ultra: 'Ultra',
  nano: 'Nano',
  flash: 'Flash',
  flux: 'FLUX',
  sdxl: 'SDXL',
  sfx: 'SFX',
  xai: 'xAI',
  ai: 'AI',
  v1: 'v1',
  v2: 'v2',
  v3: 'v3',
  v4: 'v4',
}

/**
 * Formats a raw gateway model identifier into a readable studio display title
 * while preserving version tokens (e.g. `gpt-image-1.5` -> `GPT Image 1.5`,
 * `doubao-seedance-2-5` -> `Doubao Seedance 2.5`).
 */
export function formatModelDisplayName(modelName: string): string {
  const trimmed = modelName.trim()
  if (!trimmed) return ''
  // Strip namespace prefix if present (e.g. `fal-ai/flux-pro` -> `flux-pro`)
  const base = trimmed.includes('/')
    ? trimmed.slice(trimmed.lastIndexOf('/') + 1)
    : trimmed

  // Normalize numeric hyphenated versions like `2-5` or `1-5` when paired cleanly
  const normalized = base.replaceAll(/(?<=\b\d)-(?=\d\b)/g, '.')
  const rawTokens = normalized.split(/[-_\s]+/).filter(Boolean)

  return rawTokens
    .map((token, index) => {
      const lower = token.toLowerCase()
      if (ACRONYM_MAP[lower]) return ACRONYM_MAP[lower]
      if (/^v?\d+(?:\.\d+)*$/i.test(token)) return token
      // Special common studio names
      if (lower === 'eleven') return 'ElevenLabs'
      if (lower === 'kling') return 'Kling'
      if (lower === 'veo') return 'Veo'
      if (lower === 'sora') return 'Sora'
      if (lower === 'grok') return 'Grok'
      if (lower === 'gemini') return 'Gemini'
      if (lower === 'seedance') return 'Seedance'
      if (lower === 'seedream') return 'Seedream'
      if (lower === 'hailuo') return 'Hailuo'
      if (lower === 'minimax') return 'MiniMax'
      if (lower === 'multilingual') return 'Multilingual'
      if (lower === 'scribe') return 'Scribe'
      if (index === 0 || /^[a-z]/.test(token)) {
        return token.charAt(0).toUpperCase() + token.slice(1)
      }
      return token
    })
    .join(' ')
}

const AUDIO_KIND_BADGE: Record<AudioKind, string> = {
  speech: 'TTS',
  sfx: 'SFX',
  music: 'Music',
  transcribe: 'STT',
  'voice-changer': 'STS',
  isolate: 'Isolate',
  align: 'Align',
}

/**
 * Derives up to 3 concise capability badges for display in the Studio ModelPicker.
 * Purely informational UI tags — never restricts which models can be called.
 */
export function deriveModelBadges(
  model: PricingModel | undefined,
  modality: CreateTool
): string[] {
  if (!model) return []
  const badges: string[] = []
  const name = model.model_name.toLowerCase()
  const desc =
    `${model.description ?? ''} ${model.tags ?? ''} ${model.supported_endpoint_types?.join(' ') ?? ''}`.toLowerCase()

  if (modality === 'image') {
    if (
      name.includes('gpt-image') ||
      name.includes('dall-e') ||
      desc.includes('mask')
    ) {
      if (name.includes('gpt-image')) badges.push('Mask')
    }
    if (
      name.includes('3-pro-image') ||
      name.includes('seedream-4') ||
      desc.includes('4k')
    ) {
      badges.push('4K')
    } else if (
      desc.includes('2k') ||
      name.includes('pro') ||
      name.includes('hd')
    ) {
      badges.push('HD')
    }
    if (
      name.includes('edit') ||
      name.includes('kontext') ||
      name.includes('gpt-image') ||
      name.includes('gemini') ||
      desc.includes('edit') ||
      desc.includes('reference')
    ) {
      badges.push('Edit')
    }
  } else if (modality === 'video') {
    if (
      name.includes('seedance') ||
      name.includes('veo') ||
      name.includes('kling') ||
      name.includes('grok-imagine-video') ||
      desc.includes('audio')
    ) {
      badges.push('Audio')
    }
    if (
      name.includes('i2v') ||
      name.includes('flf') ||
      desc.includes('frame')
    ) {
      badges.push('Frames')
    } else if (!name.includes('t2v')) {
      badges.push('I2V')
    }
    if (
      name.includes('1080') ||
      name.includes('pro') ||
      name.includes('veo-3') ||
      name.includes('seedance-2')
    ) {
      badges.push('1080p')
    }
  } else if (modality === 'audio') {
    const kind = getAudioKind(model)
    if (kind) badges.push(AUDIO_KIND_BADGE[kind])
    if (name === 'eleven_v3' || desc.includes('dialogue')) {
      badges.push('Dialogue')
    }
    if (name.includes('minimax') || name.includes('hd')) {
      badges.push('HD')
    }
  }

  return [...new Set(badges)].slice(0, 3)
}
