import {
  composeMusic,
  generateSoundEffect,
  synthesizeSpeech,
} from '@/features/create/lib/audio-api'
import { getImageCapabilities } from '@/features/create/lib/image-capabilities-api'
import {
  generateImages,
  generateSpeech,
  getVideoCapabilities,
  submitVideo,
  uploadPlaygroundAsset,
  type VideoSubmitInput,
} from '@/features/playground/api'
import { persistGeneratedMediaAsset } from '@/features/playground/lib/download-generated-media'
import { DEFAULT_STUDIO_SETTINGS } from '@/features/playground/lib/storage/store-migration'
import {
  getAudioCapabilities,
  inferFallbackAudioCapabilities,
  type AudioModelCapabilities,
} from '@/features/playground/lib/studio/audio-capabilities'
import {
  assignVideoReferences,
  getVideoUploadProfile,
  resolveVideoOptions,
  type VideoModelCapabilities,
} from '@/features/playground/lib/studio/video-capabilities'
import type { StudioSettings } from '@/features/playground/types'
import { getUserTaskLogs } from '@/features/usage-logs/api'
import type { TaskLog } from '@/features/usage-logs/types'

export type CanvasGenerationSettings = {
  model: string
  group: string
  size?: string
  quality?: string
  count?: number
  background?: string
  seed?: number | null
  negativePrompt?: string
  cameraControl?: string
  seconds?: string
  aspectRatio?: string
  resolution?: string
  generateAudio?: boolean
  videoReferenceMode?: 'frames' | 'references'
  audioVoice?: string
  audioFormat?: string
  audioSpeed?: string
  audioInstructions?: string
  audioEmotion?: string
  audioPitch?: number
  audioVolume?: number
}

export type CanvasImageGenerationResult = {
  images: Array<{
    url: string
    assetId?: number
    naturalWidth?: number
    naturalHeight?: number
  }>
}

const VIDEO_POLL_INTERVAL_MS = 5000
const VIDEO_POLL_TIMEOUT_MS = 10 * 60 * 1000

function buildImageStudioSettings(
  settings: CanvasGenerationSettings
): StudioSettings {
  return {
    ...DEFAULT_STUDIO_SETTINGS,
    imageCount: settings.count ?? 1,
    imageSize: settings.size || DEFAULT_STUDIO_SETTINGS.imageSize,
    imageQuality: settings.quality || DEFAULT_STUDIO_SETTINGS.imageQuality,
    imageAspectRatio:
      settings.aspectRatio || DEFAULT_STUDIO_SETTINGS.imageAspectRatio,
    imageResolution:
      settings.resolution || DEFAULT_STUDIO_SETTINGS.imageResolution,
    imageBackground:
      settings.background || DEFAULT_STUDIO_SETTINGS.imageBackground,
    imageSeed: settings.seed ?? DEFAULT_STUDIO_SETTINGS.imageSeed,
    imageNegativePrompt:
      settings.negativePrompt ?? DEFAULT_STUDIO_SETTINGS.imageNegativePrompt,
  }
}

/**
 * Resolves node settings against the model's capability profile and splits
 * connected images into first/last frames or reference images. Exported so
 * the request contract can be asserted without a network.
 */
export function buildCanvasVideoSubmitInput(input: {
  prompt: string
  referenceImages: string[]
  disableLastFrame?: boolean
  settings: CanvasGenerationSettings
  capabilities?: VideoModelCapabilities
}): VideoSubmitInput {
  const capabilities = input.capabilities
  if (!capabilities) throw new Error('Video capabilities are unavailable.')
  let mode: 'text' | 'frames' | 'references' = 'text'
  if (input.referenceImages.length > 0) {
    mode =
      input.settings.videoReferenceMode === 'references'
        ? 'references'
        : 'frames'
  }
  const options = resolveVideoOptions(
    capabilities,
    {
      aspectRatio: input.settings.aspectRatio,
      resolution: input.settings.resolution,
      seconds: input.settings.seconds,
      size: input.settings.size,
      generateAudio: input.settings.generateAudio,
      referenceMode: input.settings.videoReferenceMode,
    },
    {
      hasImage: input.referenceImages.length > 0,
      mode,
    }
  )
  const assigned = assignVideoReferences({
    capabilities,
    references: input.referenceImages,
    referenceMode: options.referenceMode,
    disableLastFrame: input.disableLastFrame,
  })
  const negative = input.settings.negativePrompt?.trim()
  return {
    model: input.settings.model,
    group: input.settings.group,
    prompt: input.prompt,
    settings: DEFAULT_STUDIO_SETTINGS,
    aspectRatio: options.aspectRatio,
    resolution: options.resolution,
    duration: options.duration,
    generateAudio: capabilities.supportsAudioToggle
      ? options.generateAudio
      : undefined,
    seed:
      capabilities.supportsSeed && typeof input.settings.seed === 'number'
        ? input.settings.seed
        : undefined,
    negativePrompt:
      capabilities.supportsNegativePrompt && negative ? negative : undefined,
    cameraControl:
      capabilities.supportsCameraControl && input.settings.cameraControl
        ? input.settings.cameraControl
        : undefined,
    capabilities,
    ...assigned,
  }
}

function buildAudioStudioSettings(
  settings: CanvasGenerationSettings,
  caps?: AudioModelCapabilities | null
): StudioSettings {
  const parsedSpeed = Number(settings.audioSpeed)
  const resolvedSpeed = Number.isFinite(parsedSpeed)
    ? parsedSpeed
    : DEFAULT_STUDIO_SETTINGS.speed
  const fallbackVoice = caps?.defaultVoice
  const voice =
    settings.audioVoice || fallbackVoice || DEFAULT_STUDIO_SETTINGS.voice
  const format =
    settings.audioFormat ||
    caps?.defaultFormat ||
    DEFAULT_STUDIO_SETTINGS.audioFormat
  return {
    ...DEFAULT_STUDIO_SETTINGS,
    voice,
    audioFormat: format,
    speed: resolvedSpeed,
    elevenVoiceId:
      settings.audioVoice ||
      (caps?.nativeElevenLabs ? caps.defaultVoice : undefined) ||
      DEFAULT_STUDIO_SETTINGS.elevenVoiceId,
    elevenSpeed: resolvedSpeed,
    elevenOutputFormat: format.includes('_')
      ? format
      : DEFAULT_STUDIO_SETTINGS.elevenOutputFormat,
    minimaxVoiceId:
      settings.audioVoice ||
      (caps?.family === 'minimax' ? caps.defaultVoice : undefined) ||
      DEFAULT_STUDIO_SETTINGS.minimaxVoiceId,
    minimaxEmotion:
      settings.audioEmotion || DEFAULT_STUDIO_SETTINGS.minimaxEmotion,
    minimaxPitch: settings.audioPitch ?? DEFAULT_STUDIO_SETTINGS.minimaxPitch,
    minimaxVolume:
      settings.audioVolume ?? DEFAULT_STUDIO_SETTINGS.minimaxVolume,
  }
}

function measureImageSize(
  url: string
): Promise<{ naturalWidth: number; naturalHeight: number } | undefined> {
  if (typeof Image === 'undefined') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const image = new Image()
    image.addEventListener('load', () => {
      resolve({
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      })
    })
    image.addEventListener('error', () => resolve(undefined))
    image.src = url
  })
}

function measureVideoSize(
  url: string
): Promise<{ naturalWidth: number; naturalHeight: number } | undefined> {
  if (typeof document === 'undefined') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const video = document.createElement('video')
    const cleanup = () => {
      video.removeAttribute('src')
      video.load()
    }
    video.addEventListener('loadedmetadata', () => {
      resolve({
        naturalWidth: video.videoWidth,
        naturalHeight: video.videoHeight,
      })
      cleanup()
    })
    video.addEventListener('error', () => {
      resolve(undefined)
      cleanup()
    })
    video.preload = 'metadata'
    video.crossOrigin = 'anonymous'
    video.src = url
  })
}

function parseTaskProgress(progress?: string): number | null {
  const parsed = Number.parseFloat(progress ?? '')
  if (!Number.isFinite(parsed)) return null
  return Math.min(100, Math.max(0, parsed))
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError')
  }
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw createAbortError()
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(createAbortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function pollCanvasVideoTask(
  taskId: string,
  options: {
    onProgress?: (progress: {
      status?: string
      percent: number | null
      taskId: string
    }) => void
    signal?: AbortSignal
  }
): Promise<TaskLog> {
  const startedAt = Date.now()
  let consecutiveErrors = 0
  while (Date.now() - startedAt < VIDEO_POLL_TIMEOUT_MS) {
    throwIfAborted(options.signal)
    let response: Awaited<ReturnType<typeof getUserTaskLogs>>
    try {
      response = await getUserTaskLogs({
        p: 1,
        page_size: 5,
        task_id: taskId,
      })
      consecutiveErrors = 0
    } catch (error) {
      throwIfAborted(options.signal)
      if (++consecutiveErrors >= 3) throw error
      await delay(VIDEO_POLL_INTERVAL_MS * consecutiveErrors, options.signal)
      continue
    }
    throwIfAborted(options.signal)
    const items = (response.data?.items ?? []) as TaskLog[]
    const task = items.find((item) => item.task_id === taskId)
    if (task) {
      options.onProgress?.({
        status: task.status,
        percent: parseTaskProgress(task.progress),
        taskId,
      })
      if (task.status === 'SUCCESS') return task
      if (task.status === 'FAILURE') {
        throw new Error(task.fail_reason || 'Video generation failed')
      }
    }
    await delay(VIDEO_POLL_INTERVAL_MS, options.signal)
  }
  throw new Error('Video generation timed out')
}

async function persistCanvasVideoResult(taskId: string): Promise<{
  url: string
  assetId?: number
  taskId: string
  naturalWidth?: number
  naturalHeight?: number
}> {
  const url = `/v1/videos/${taskId}/content`
  let finalUrl = url
  let assetId: number | undefined
  try {
    const asset = await persistGeneratedMediaAsset(
      url,
      `canvas-video-${taskId}.mp4`,
      'video'
    )
    finalUrl = asset.url
    assetId = asset.id
  } catch {
    // The authenticated content endpoint remains a usable fallback.
  }
  const measured = await measureVideoSize(finalUrl)
  return {
    url: finalUrl,
    assetId,
    taskId,
    naturalWidth: measured?.naturalWidth,
    naturalHeight: measured?.naturalHeight,
  }
}

export async function resumeCanvasVideoGeneration(input: {
  taskId: string
  onProgress?: (progress: {
    status?: string
    percent: number | null
    taskId: string
  }) => void
  signal?: AbortSignal
}): Promise<{
  url: string
  assetId?: number
  taskId: string
  naturalWidth?: number
  naturalHeight?: number
}> {
  await pollCanvasVideoTask(input.taskId, input)
  throwIfAborted(input.signal)
  const result = await persistCanvasVideoResult(input.taskId)
  throwIfAborted(input.signal)
  return result
}

export async function runCanvasImageGeneration(input: {
  prompt: string
  referenceImages: string[]
  settings: CanvasGenerationSettings
}): Promise<CanvasImageGenerationResult> {
  let capabilities = null
  try {
    capabilities = await getImageCapabilities(
      input.settings.group,
      input.settings.model
    )
  } catch {
    capabilities = null
  }
  const [referenceImage, ...extraReferences] = input.referenceImages
  const generated = await generateImages({
    model: input.settings.model,
    group: input.settings.group,
    prompt: input.prompt,
    settings: buildImageStudioSettings(input.settings),
    referenceImage,
    referenceImages: extraReferences,
    editMode: Boolean(referenceImage),
    capabilities,
  })

  const timestamp = Date.now()
  const images = await Promise.all(
    generated.map(async (item, index) => {
      let url = item.url
      let assetId = item.assetId
      try {
        const asset = await persistGeneratedMediaAsset(
          item.url,
          `canvas-image-${timestamp}-${index}.png`,
          'image'
        )
        url = asset.url
        assetId = asset.id
      } catch {
        // Prefer original URL when asset persistence fails.
      }
      const measured = await measureImageSize(url)
      return {
        url,
        assetId,
        naturalWidth: measured?.naturalWidth,
        naturalHeight: measured?.naturalHeight,
      }
    })
  )

  return { images }
}

export async function runCanvasVideoGeneration(input: {
  prompt: string
  referenceImages: string[]
  /** when true the second upstream image is not sent as the tail frame */
  disableLastFrame?: boolean
  settings: CanvasGenerationSettings
  onProgress?: (progress: {
    status?: string
    percent: number | null
    taskId: string
  }) => void
  signal?: AbortSignal
  /** Concurrency gate for the submit request only (not the polling). */
  schedule?: <T>(task: () => Promise<T>) => Promise<T>
}): Promise<{
  url: string
  assetId?: number
  taskId: string
  naturalWidth?: number
  naturalHeight?: number
}> {
  throwIfAborted(input.signal)
  let requestedMode: 'text' | 'frames' | 'references' = 'text'
  if (input.referenceImages.length) {
    requestedMode =
      input.settings.videoReferenceMode === 'references'
        ? 'references'
        : 'frames'
  }
  const profiles = await getVideoCapabilities(
    input.settings.group,
    input.settings.model
  )
  const referenceMode = getVideoUploadProfile(
    profiles,
    input.settings.videoReferenceMode ?? 'frames'
  )?.mode
  if (input.referenceImages.length && referenceMode) {
    requestedMode = referenceMode
  }
  const capabilities = profiles[requestedMode]
  if (!capabilities) {
    throw new Error('This video mode is unavailable for the selected model.')
  }
  const submitInput = buildCanvasVideoSubmitInput({
    prompt: input.prompt,
    referenceImages: input.referenceImages,
    disableLastFrame: input.disableLastFrame,
    settings: { ...input.settings, videoReferenceMode: referenceMode },
    capabilities,
  })
  const submission = input.schedule
    ? await input.schedule(() => {
        throwIfAborted(input.signal)
        return submitVideo(submitInput)
      })
    : await submitVideo(submitInput)
  const taskId = submission.taskId
  input.onProgress?.({
    status: submission.status,
    percent: null,
    taskId,
  })
  throwIfAborted(input.signal)
  await pollCanvasVideoTask(taskId, {
    onProgress: input.onProgress,
    signal: input.signal,
  })

  throwIfAborted(input.signal)
  const result = await persistCanvasVideoResult(taskId)
  throwIfAborted(input.signal)
  return result
}

function resolveCanvasAudioExtension(rawFormat: string): string {
  if (rawFormat.startsWith('opus')) return 'opus'
  if (rawFormat.startsWith('wav')) return 'wav'
  if (rawFormat.startsWith('mp3')) return 'mp3'
  return rawFormat || 'mp3'
}

export async function runCanvasAudioGeneration(input: {
  text: string
  settings: CanvasGenerationSettings
}): Promise<{ url: string; assetId?: number }> {
  let serverCaps: AudioModelCapabilities | null = null
  try {
    serverCaps = await getAudioCapabilities(
      input.settings.group,
      input.settings.model
    )
  } catch {
    serverCaps = null
  }
  const caps =
    serverCaps ?? inferFallbackAudioCapabilities(input.settings.model)
  const studioSettings = buildAudioStudioSettings(input.settings, caps)
  const call = { model: input.settings.model, group: input.settings.group }
  let blob: Blob
  if (caps?.nativeElevenLabs && caps.tool === 'sfx') {
    blob = await generateSoundEffect({
      ...call,
      text: input.text,
      settings: studioSettings,
    })
  } else if (caps?.nativeElevenLabs && caps.tool === 'music') {
    blob = await composeMusic({
      ...call,
      prompt: input.text,
      settings: studioSettings,
    })
  } else if (caps?.nativeElevenLabs) {
    blob = await synthesizeSpeech({
      ...call,
      text: input.text,
      settings: studioSettings,
    })
  } else if (caps?.family === 'minimax') {
    const emotion = studioSettings.minimaxEmotion
    blob = await generateSpeech({
      ...call,
      text: input.text,
      settings: studioSettings,
      voiceId: studioSettings.minimaxVoiceId,
      metadata: {
        voice_setting: {
          voice_id: studioSettings.minimaxVoiceId,
          speed: studioSettings.speed,
          vol: studioSettings.minimaxVolume,
          pitch: studioSettings.minimaxPitch,
          ...(emotion && emotion !== 'neutral' ? { emotion } : {}),
        },
      },
    })
  } else {
    blob = await generateSpeech({
      ...call,
      text: input.text,
      settings: studioSettings,
      voiceId: input.settings.audioVoice,
      ...(!caps || caps.supportsInstructions
        ? { instructions: input.settings.audioInstructions }
        : {}),
    })
  }

  const rawFormat = caps?.nativeElevenLabs
    ? studioSettings.elevenOutputFormat
    : studioSettings.audioFormat
  const extension = resolveCanvasAudioExtension(rawFormat)
  const file = new File([blob], `canvas-audio-${Date.now()}.${extension}`, {
    type: blob.type || `audio/${extension}`,
  })

  try {
    const asset = await uploadPlaygroundAsset(file, 'audio')
    return { url: asset.url, assetId: asset.id }
  } catch {
    return { url: URL.createObjectURL(blob) }
  }
}
