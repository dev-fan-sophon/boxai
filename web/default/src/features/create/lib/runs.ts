import type { PlaygroundRun } from '@/features/playground/api'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import { AUDIO_TOOLS } from '@/features/playground/lib/studio/audio-settings'
import type { StudioSettings } from '@/features/playground/types'

import type { CreateTool } from '../constants'

export function parseRunParams(
  paramsJson?: string
): Record<string, unknown> | null {
  if (!paramsJson) return null
  try {
    const parsed = JSON.parse(paramsJson) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

export function parseRunTags(raw?: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return []
  }
}

/** Applies stored recipe params back onto studio settings when reusing a run. */
export function applyRunParamsToSettings(
  modality: CreateTool,
  params: Record<string, unknown>,
  prev: StudioSettings
): StudioSettings {
  const next = { ...prev }
  if (modality === 'image') {
    if (typeof params.size === 'string') next.imageSize = params.size
    if (typeof params.aspectRatio === 'string') {
      next.imageAspectRatio = params.aspectRatio
    }
    if (typeof params.resolution === 'string') {
      next.imageResolution = params.resolution
    }
    if (typeof params.quality === 'string') next.imageQuality = params.quality
    if (typeof params.background === 'string') {
      next.imageBackground = params.background
    }
    if (typeof params.outputFormat === 'string') {
      next.imageOutputFormat = params.outputFormat
    }
    if (typeof params.seed === 'number' && Number.isFinite(params.seed)) {
      next.imageSeed = params.seed
    }
    if (typeof params.negativePrompt === 'string') {
      next.imageNegativePrompt = params.negativePrompt
    }
    return next
  }
  if (modality === 'video') {
    if (typeof params.aspectRatio === 'string') {
      next.videoAspectRatio = params.aspectRatio
    }
    if (typeof params.resolution === 'string') {
      next.videoResolution = params.resolution
    }
    if (
      typeof params.duration === 'number' &&
      Number.isFinite(params.duration)
    ) {
      next.videoDuration = params.duration
    }
    if (typeof params.generateAudio === 'boolean') {
      next.videoGenerateAudio = params.generateAudio
    }
    if (typeof params.seed === 'number' && Number.isFinite(params.seed)) {
      next.videoSeed = params.seed
    }
    if (typeof params.watermark === 'boolean') {
      next.videoWatermark = params.watermark
    }
    if (typeof params.negativePrompt === 'string') {
      next.videoNegativePrompt = params.negativePrompt
    }
    if (typeof params.cameraControl === 'string') {
      next.videoCameraControl = params.cameraControl
    }
    return next
  }
  if (
    typeof params.audioTool === 'string' &&
    AUDIO_TOOLS.includes(params.audioTool as (typeof AUDIO_TOOLS)[number])
  ) {
    next.audioTool = params.audioTool as (typeof AUDIO_TOOLS)[number]
  }
  if (typeof params.voice === 'string') {
    next.voice = params.voice
    next.minimaxVoiceId = params.voice
    next.elevenVoiceId = params.voice
  }
  if (typeof params.speed === 'number' && Number.isFinite(params.speed)) {
    next.speed = params.speed
    next.elevenSpeed = params.speed
  }
  if (typeof params.format === 'string') {
    next.audioFormat = params.format
    next.elevenOutputFormat = params.format
  }
  if (typeof params.emotion === 'string') next.minimaxEmotion = params.emotion
  if (typeof params.pitch === 'number' && Number.isFinite(params.pitch)) {
    next.minimaxPitch = params.pitch
  }
  if (typeof params.volume === 'number' && Number.isFinite(params.volume)) {
    next.minimaxVolume = params.volume
  }
  if (typeof params.languageBoost === 'string') {
    next.minimaxLanguageBoost = params.languageBoost
  }
  if (
    typeof params.stability === 'number' &&
    Number.isFinite(params.stability)
  ) {
    next.elevenStability = params.stability
  }
  if (
    typeof params.similarity === 'number' &&
    Number.isFinite(params.similarity)
  ) {
    next.elevenSimilarity = params.similarity
  }
  if (typeof params.style === 'number' && Number.isFinite(params.style)) {
    next.elevenStyle = params.style
  }
  if (typeof params.sfxDuration === 'number' || params.sfxDuration === null) {
    next.sfxDuration = params.sfxDuration as number | null
  }
  if (
    typeof params.musicLengthSeconds === 'number' ||
    params.musicLengthSeconds === null
  ) {
    next.musicLengthSeconds = params.musicLengthSeconds as number | null
  }
  if (typeof params.musicInstrumental === 'boolean') {
    next.musicInstrumental = params.musicInstrumental
  }
  return next
}

/** Server run row as the feed and tile components read it. */
export function runToSummary(run: PlaygroundRun): StudioRunSummary {
  const tags = parseRunTags(run.tags)
  return {
    id: run.id,
    model: run.model,
    prompt: run.prompt,
    resultUrl: run.result_url || undefined,
    assetId: run.asset_id || undefined,
    taskId: run.task_id || undefined,
    batchId: run.batch_id || undefined,
    paramsJson: run.params_json || undefined,
    favorite: run.favorite === true ? true : undefined,
    tags: tags.length > 0 ? tags : undefined,
    folder: run.folder || undefined,
    createdAt: run.created_at ? run.created_at * 1000 : undefined,
  }
}
