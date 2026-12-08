import { api } from '@/lib/api'

import { API_ENDPOINTS } from '../../constants'
import { AUDIO_LANGUAGES, elevenTtsCharLimit } from './audio-settings'
import type { AudioKind } from './model-modality'

export type AudioVoiceOption = {
  id: string
  name: string
  language?: string
  gender?: string
  style?: string
}

export type AudioRange = {
  min: number
  max: number
  step?: number
  default?: number
}

export type AudioModelCapabilities = {
  family:
    | 'elevenlabs'
    | 'minimax'
    | 'volcengine'
    | 'gemini'
    | 'openai'
    | 'generic'
  tool: AudioKind
  nativeElevenLabs: boolean
  voices: AudioVoiceOption[]
  defaultVoice?: string
  supportsVoicePicker: boolean
  supportsDialogue: boolean
  supportsTimestamps: boolean
  supportsCompositionPlan: boolean
  supportsInstructions: boolean
  supportsEmotion: boolean
  emotions: string[]
  supportsPitch: boolean
  supportsVolume: boolean
  supportsLanguageBoost: boolean
  languages: string[]
  speedRange?: AudioRange
  durationRange?: AudioRange
  formats: string[]
  defaultFormat?: string
  maxChars: number
  billingUnit: 'characters' | 'audio_seconds' | 'music_seconds'
}

const VALID_FAMILIES = new Set<string>([
  'elevenlabs',
  'minimax',
  'volcengine',
  'gemini',
  'openai',
  'generic',
])

const VALID_TOOLS = new Set<string>([
  'speech',
  'sfx',
  'music',
  'transcribe',
  'voice-changer',
  'isolate',
  'align',
])

const OPENAI_VOICES: AudioVoiceOption[] = [
  { id: 'alloy', name: 'Alloy', style: 'neutral' },
  { id: 'ash', name: 'Ash', style: 'warm' },
  { id: 'ballad', name: 'Ballad', style: 'expressive' },
  { id: 'coral', name: 'Coral', style: 'bright' },
  { id: 'echo', name: 'Echo', style: 'deep' },
  { id: 'fable', name: 'Fable', style: 'storytelling' },
  { id: 'onyx', name: 'Onyx', style: 'authoritative' },
  { id: 'nova', name: 'Nova', style: 'energetic' },
  { id: 'sage', name: 'Sage', style: 'calm' },
  { id: 'shimmer', name: 'Shimmer', style: 'gentle' },
  { id: 'verse', name: 'Verse', style: 'versatile' },
  { id: 'marin', name: 'Marin', style: 'natural' },
  { id: 'cedar', name: 'Cedar', style: 'crisp' },
]

const MINIMAX_VOICES: AudioVoiceOption[] = [
  {
    id: 'English_expressive_narrator',
    name: 'Expressive Narrator',
    language: 'en',
    style: 'expressive',
  },
  {
    id: 'English_CalmWoman',
    name: 'Calm Woman',
    language: 'en',
    gender: 'female',
    style: 'calm',
  },
  {
    id: 'English_Gentle-voiced_man',
    name: 'Gentle Man',
    language: 'en',
    gender: 'male',
    style: 'gentle',
  },
  {
    id: 'Vietnamese_kindhearted_girl',
    name: 'Vietnamese Kindhearted Girl',
    language: 'vi',
    gender: 'female',
    style: 'warm',
  },
  {
    id: 'Vietnamese_gentle_man',
    name: 'Vietnamese Gentle Man',
    language: 'vi',
    gender: 'male',
    style: 'gentle',
  },
  {
    id: 'female-shaonv',
    name: 'Youthful Female',
    language: 'zh',
    gender: 'female',
  },
  { id: 'male-qn-qingse', name: 'Fresh Male', language: 'zh', gender: 'male' },
  {
    id: 'female-yujie',
    name: 'Mature Female',
    language: 'zh',
    gender: 'female',
  },
  {
    id: 'male-qn-jingying',
    name: 'Executive Male',
    language: 'zh',
    gender: 'male',
  },
  {
    id: 'presenter_male',
    name: 'Male Presenter',
    language: 'zh',
    gender: 'male',
    style: 'broadcast',
  },
  {
    id: 'presenter_female',
    name: 'Female Presenter',
    language: 'zh',
    gender: 'female',
    style: 'broadcast',
  },
  {
    id: 'audiobook_male_1',
    name: 'Male Audiobooks',
    language: 'zh',
    gender: 'male',
    style: 'storytelling',
  },
  {
    id: 'audiobook_female_1',
    name: 'Female Audiobooks',
    language: 'zh',
    gender: 'female',
    style: 'storytelling',
  },
]

const MINIMAX_EMOTIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'fearful',
  'disgusted',
  'surprised',
  'calm',
  'fluent',
  'whisper',
]

const MINIMAX_LANGUAGES = [
  'auto',
  'Vietnamese',
  'English',
  'Chinese',
  'Japanese',
  'Korean',
  'French',
  'Russian',
  'Thai',
  'Indonesian',
  'Spanish',
  'German',
]

const ELEVEN_FORMATS = [
  'mp3_44100_128',
  'mp3_44100_192',
  'mp3_44100_64',
  'mp3_22050_32',
  'opus_48000_128',
  'opus_48000_64',
  'wav_44100',
  'wav_22050',
]

const STANDARD_FORMATS = ['mp3', 'opus', 'aac', 'flac', 'wav']

function parseRange(raw: unknown): AudioRange | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const rec = raw as Record<string, unknown>
  const min = Number(rec.min)
  const max = Number(rec.max)
  if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined
  const step = Number(rec.step)
  const def = Number(rec.default)
  return {
    min,
    max,
    ...(Number.isFinite(step) ? { step } : {}),
    ...(Number.isFinite(def) ? { default: def } : {}),
  }
}

function stringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string')
}

function parseVoices(raw: unknown): AudioVoiceOption[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object'
    )
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id : '',
      name: typeof item.name === 'string' ? item.name : '',
      ...(typeof item.language === 'string'
        ? { language: item.language }
        : {}),
      ...(typeof item.gender === 'string' ? { gender: item.gender } : {}),
      ...(typeof item.style === 'string' ? { style: item.style } : {}),
    }))
    .filter((item) => item.id !== '')
}

export function parseAudioCapabilities(
  data: unknown
): AudioModelCapabilities | null {
  if (!data || typeof data !== 'object') return null
  const raw = data as Record<string, unknown>
  if (typeof raw.family !== 'string' || !VALID_FAMILIES.has(raw.family)) {
    return null
  }
  if (typeof raw.tool !== 'string' || !VALID_TOOLS.has(raw.tool)) return null
  const unit = raw.billingUnit
  const billingUnit: AudioModelCapabilities['billingUnit'] =
    unit === 'audio_seconds' || unit === 'music_seconds' ? unit : 'characters'
  return {
    family: raw.family as AudioModelCapabilities['family'],
    tool: raw.tool as AudioKind,
    nativeElevenLabs: raw.nativeElevenLabs === true,
    voices: parseVoices(raw.voices),
    defaultVoice:
      typeof raw.defaultVoice === 'string' ? raw.defaultVoice : undefined,
    supportsVoicePicker: raw.supportsVoicePicker === true,
    supportsDialogue: raw.supportsDialogue === true,
    supportsTimestamps: raw.supportsTimestamps === true,
    supportsCompositionPlan: raw.supportsCompositionPlan === true,
    supportsInstructions: raw.supportsInstructions === true,
    supportsEmotion: raw.supportsEmotion === true,
    emotions: stringArray(raw.emotions),
    supportsPitch: raw.supportsPitch === true,
    supportsVolume: raw.supportsVolume === true,
    supportsLanguageBoost: raw.supportsLanguageBoost === true,
    languages: stringArray(raw.languages),
    speedRange: parseRange(raw.speedRange),
    durationRange: parseRange(raw.durationRange),
    formats: stringArray(raw.formats),
    defaultFormat:
      typeof raw.defaultFormat === 'string' ? raw.defaultFormat : undefined,
    maxChars: Math.max(0, Math.floor(Number(raw.maxChars) || 0)),
    billingUnit,
  }
}

export function inferFallbackAudioCapabilities(
  modelName: string
): AudioModelCapabilities | null {
  const lower = (modelName.trim().toLowerCase().split('/').pop() ?? '').trim()
  if (!lower) return null

  const standardLanguages = [...AUDIO_LANGUAGES]

  if (
    lower.startsWith('eleven_') ||
    lower.startsWith('elevenlabs-') ||
    lower.startsWith('scribe_') ||
    lower.startsWith('music_v')
  ) {
    const base: AudioModelCapabilities = {
      family: 'elevenlabs',
      tool: 'speech',
      nativeElevenLabs: true,
      voices: [],
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions: false,
      supportsEmotion: false,
      emotions: [],
      supportsPitch: false,
      supportsVolume: false,
      supportsLanguageBoost: false,
      languages: standardLanguages,
      formats: [...ELEVEN_FORMATS],
      defaultFormat: 'mp3_44100_128',
      maxChars: 0,
      billingUnit: 'characters',
    }
    if (lower.startsWith('eleven_text_to_sound')) {
      return {
        ...base,
        tool: 'sfx',
        durationRange: { min: 0.5, max: 30, step: 0.5, default: 5 },
        maxChars: 5000,
      }
    }
    if (lower.startsWith('music_v')) {
      return {
        ...base,
        tool: 'music',
        supportsCompositionPlan: true,
        durationRange: { min: 3, max: 600, step: 1, default: 30 },
        formats: [
          'mp3_44100_128',
          'mp3_44100_192',
          'mp3_44100_64',
          'mp3_22050_32',
        ],
        billingUnit: 'music_seconds',
      }
    }
    if (lower.startsWith('scribe_')) {
      return {
        ...base,
        tool: 'transcribe',
        formats: ['json'],
        defaultFormat: 'json',
        billingUnit: 'audio_seconds',
      }
    }
    if (lower.includes('_sts_')) {
      return {
        ...base,
        tool: 'voice-changer',
        supportsVoicePicker: true,
        defaultVoice: 'JBFqnCBsd6RMkjVDRZzb',
        billingUnit: 'audio_seconds',
      }
    }
    if (lower === 'elevenlabs-audio-isolation') {
      return {
        ...base,
        tool: 'isolate',
        formats: [],
        defaultFormat: '',
        billingUnit: 'audio_seconds',
      }
    }
    if (lower === 'elevenlabs-forced-alignment') {
      return {
        ...base,
        tool: 'align',
        formats: ['json'],
        defaultFormat: 'json',
        billingUnit: 'audio_seconds',
      }
    }
    return {
      ...base,
      supportsVoicePicker: true,
      defaultVoice: 'JBFqnCBsd6RMkjVDRZzb',
      supportsDialogue: true,
      supportsTimestamps: true,
      speedRange: { min: 0.7, max: 1.2, step: 0.05, default: 1 },
      maxChars: elevenTtsCharLimit(lower),
    }
  }

  if (lower.startsWith('speech-')) {
    return {
      family: 'minimax',
      tool: 'speech',
      nativeElevenLabs: false,
      voices: [...MINIMAX_VOICES],
      defaultVoice: 'English_expressive_narrator',
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions: false,
      supportsEmotion: true,
      emotions: [...MINIMAX_EMOTIONS],
      supportsPitch: true,
      supportsVolume: true,
      supportsLanguageBoost: true,
      languages: [...MINIMAX_LANGUAGES],
      speedRange: { min: 0.5, max: 2, step: 0.05, default: 1 },
      formats: ['mp3', 'wav', 'flac', 'aac', 'pcm'],
      defaultFormat: 'mp3',
      maxChars: 10000,
      billingUnit: 'characters',
    }
  }

  if (lower.includes('whisper') || lower.includes('transcribe')) {
    return {
      family: 'openai',
      tool: 'transcribe',
      nativeElevenLabs: false,
      voices: [],
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions: false,
      supportsEmotion: false,
      emotions: [],
      supportsPitch: false,
      supportsVolume: false,
      supportsLanguageBoost: false,
      languages: standardLanguages,
      formats: ['json', 'text', 'srt', 'vtt'],
      maxChars: 0,
      billingUnit: 'audio_seconds',
    }
  }

  if (lower.includes('volc') || lower.includes('seed-tts')) {
    return {
      family: 'volcengine',
      tool: 'speech',
      nativeElevenLabs: false,
      voices: OPENAI_VOICES.slice(0, 6),
      defaultVoice: 'alloy',
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions: false,
      supportsEmotion: false,
      emotions: [],
      supportsPitch: false,
      supportsVolume: false,
      supportsLanguageBoost: false,
      languages: standardLanguages,
      speedRange: { min: 0.5, max: 2, step: 0.05, default: 1 },
      formats: [...STANDARD_FORMATS],
      defaultFormat: 'mp3',
      maxChars: 4096,
      billingUnit: 'characters',
    }
  }

  if (lower.includes('gemini') && lower.includes('tts')) {
    return {
      family: 'gemini',
      tool: 'speech',
      nativeElevenLabs: false,
      voices: [...OPENAI_VOICES],
      defaultVoice: 'alloy',
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions: false,
      supportsEmotion: false,
      emotions: [],
      supportsPitch: false,
      supportsVolume: false,
      supportsLanguageBoost: false,
      languages: standardLanguages,
      formats: [...STANDARD_FORMATS],
      defaultFormat: 'mp3',
      maxChars: 8192,
      billingUnit: 'characters',
    }
  }

  if (lower.startsWith('gpt-') || lower.startsWith('tts-')) {
    return {
      family: 'openai',
      tool: 'speech',
      nativeElevenLabs: false,
      voices: [...OPENAI_VOICES],
      defaultVoice: 'alloy',
      supportsVoicePicker: false,
      supportsDialogue: false,
      supportsTimestamps: false,
      supportsCompositionPlan: false,
      supportsInstructions:
        lower.includes('gpt-4o') || lower.includes('-tts'),
      supportsEmotion: false,
      emotions: [],
      supportsPitch: false,
      supportsVolume: false,
      supportsLanguageBoost: false,
      languages: standardLanguages,
      speedRange: { min: 0.25, max: 4, step: 0.05, default: 1 },
      formats: [...STANDARD_FORMATS],
      defaultFormat: 'mp3',
      maxChars: 4096,
      billingUnit: 'characters',
    }
  }

  return {
    family: 'generic',
    tool: 'speech',
    nativeElevenLabs: false,
    voices: [...OPENAI_VOICES],
    defaultVoice: 'alloy',
    supportsVoicePicker: false,
    supportsDialogue: false,
    supportsTimestamps: false,
    supportsCompositionPlan: false,
    supportsInstructions: false,
    supportsEmotion: false,
    emotions: [],
    supportsPitch: false,
    supportsVolume: false,
    supportsLanguageBoost: false,
    languages: standardLanguages,
    speedRange: { min: 0.5, max: 2, step: 0.05, default: 1 },
    formats: [...STANDARD_FORMATS],
    defaultFormat: 'mp3',
    maxChars: 4096,
    billingUnit: 'characters',
  }
}

export async function getAudioCapabilities(
  group: string,
  model: string
): Promise<AudioModelCapabilities | null> {
  const response = await api.get(API_ENDPOINTS.AUDIO_CAPABILITIES, {
    params: { group, model },
  })
  if (!response.data?.success) return null
  return parseAudioCapabilities(response.data?.data)
}
