import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  composeMusic,
  generateSoundEffect,
  synthesizeSpeech,
} from '@/features/create/lib/audio-api'
import { getImageCapabilities } from '@/features/create/lib/image-capabilities-api'
import {
  generateSpeech,
  getVideoCapabilities,
  submitVideo,
  uploadPlaygroundAsset,
} from '@/features/playground/api'
import { persistGeneratedMediaAsset } from '@/features/playground/lib/download-generated-media'
import { getAudioCapabilities } from '@/features/playground/lib/studio/audio-capabilities'
import type { VideoModelCapabilities } from '@/features/playground/lib/studio/video-capabilities'
import { getUserTaskLogs } from '@/features/usage-logs/api'

import {
  buildCanvasVideoSubmitInput,
  pollCanvasVideoTask,
  runCanvasAudioGeneration,
  runCanvasVideoGeneration,
  resumeCanvasVideoGeneration,
} from './canvas-generation-runner'

vi.mock('@/features/playground/api', () => ({
  generateImages: vi.fn(),
  generateSpeech: vi.fn(),
  getVideoCapabilities: vi.fn(),
  submitVideo: vi.fn(),
  uploadPlaygroundAsset: vi.fn(),
}))
vi.mock('@/features/create/lib/image-capabilities-api', () => ({
  getImageCapabilities: vi.fn(),
}))
vi.mock('@/features/create/lib/audio-api', () => ({
  composeMusic: vi.fn(),
  generateSoundEffect: vi.fn(),
  synthesizeSpeech: vi.fn(),
}))
vi.mock(
  '@/features/playground/lib/studio/audio-capabilities',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/playground/lib/studio/audio-capabilities')
    >()),
    getAudioCapabilities: vi.fn(),
  })
)
vi.mock('@/features/playground/lib/download-generated-media', () => ({
  persistGeneratedMediaAsset: vi.fn(),
}))
vi.mock('@/features/usage-logs/api', () => ({ getUserTaskLogs: vi.fn() }))

const images = ['data:a', 'data:b']
const capabilities: VideoModelCapabilities = {
  family: 'seedance-2',
  aspectRatios: ['16:9', '9:16'],
  resolutions: ['720p', '1080p'],
  imageOnlyResolutions: [],
  durations: [5, 8],
  durationRange: { min: 5, max: 8 },
  defaults: { aspectRatio: '16:9', resolution: '720p', duration: 5 },
  maxReferenceImages: 12,
  supportsLastFrame: true,
  requiresImage: false,
  supportsAudioToggle: true,
  usesVolcengineMetadata: true,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getVideoCapabilities).mockResolvedValue({ text: capabilities })
  vi.mocked(getImageCapabilities).mockResolvedValue(null)
  vi.mocked(getAudioCapabilities).mockResolvedValue(null)
})

describe('canvas video observation lifecycle', () => {
  it('reports an accepted task before respecting cancellation during submit', async () => {
    const controller = new AbortController()
    vi.mocked(submitVideo).mockImplementation(async () => {
      controller.abort()
      return { taskId: 'accepted', status: 'SUBMITTED' }
    })
    const onProgress = vi.fn()
    await expect(
      runCanvasVideoGeneration({
        prompt: 'p',
        referenceImages: [],
        settings: { model: 'seedance-2-0', group: '' },
        signal: controller.signal,
        onProgress,
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(onProgress).toHaveBeenCalledWith({
      taskId: 'accepted',
      status: 'SUBMITTED',
      percent: null,
    })
    expect(getUserTaskLogs).not.toHaveBeenCalled()
  })

  it('drops a result when cancellation happens during persistence', async () => {
    const controller = new AbortController()
    vi.mocked(getUserTaskLogs).mockResolvedValue({
      data: { items: [{ task_id: 'task', status: 'SUCCESS' }] },
    } as Awaited<ReturnType<typeof getUserTaskLogs>>)
    vi.mocked(persistGeneratedMediaAsset).mockImplementation(async () => {
      controller.abort()
      throw new Error('storage unavailable')
    })
    await expect(
      resumeCanvasVideoGeneration({ taskId: 'task', signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('reports terminal failure from upstream, but not from a transport rejection', async () => {
    const onProgress = vi.fn()
    vi.useFakeTimers()
    vi.mocked(getUserTaskLogs).mockRejectedValue(new Error('offline'))
    try {
      const rejection = expect(
        resumeCanvasVideoGeneration({ taskId: 'task', onProgress })
      ).rejects.toThrow('offline')
      await vi.runAllTimersAsync()
      await rejection
      expect(getUserTaskLogs).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
    expect(onProgress).not.toHaveBeenCalled()
    vi.mocked(getUserTaskLogs).mockResolvedValueOnce({
      data: {
        items: [
          { task_id: 'task', status: 'FAILURE', fail_reason: 'rejected' },
        ],
      },
    } as Awaited<ReturnType<typeof getUserTaskLogs>>)
    await expect(
      resumeCanvasVideoGeneration({ taskId: 'task', onProgress })
    ).rejects.toThrow('rejected')
    expect(onProgress).toHaveBeenCalledWith({
      taskId: 'task',
      status: 'FAILURE',
      percent: null,
    })
  })

  it('recovers from a transient polling failure without resubmitting the video', async () => {
    vi.useFakeTimers()
    const task = { task_id: 'accepted', status: 'SUCCESS', progress: '100%' }
    vi.mocked(getUserTaskLogs)
      .mockRejectedValueOnce(new Error('temporary 503'))
      .mockResolvedValueOnce({ data: { items: [task] } } as Awaited<
        ReturnType<typeof getUserTaskLogs>
      >)
    try {
      const result = pollCanvasVideoTask('accepted', {})
      await vi.runAllTimersAsync()
      expect(await result).toEqual(task)
      expect(getUserTaskLogs).toHaveBeenCalledTimes(2)
      expect(submitVideo).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('buildCanvasVideoSubmitInput', () => {
  it('sends first and last frame in frames mode, and only the first when the tail is disabled', () => {
    const settings = { model: 'seedance-2-0', group: 'g', seconds: '8' }
    const withTail = buildCanvasVideoSubmitInput({
      prompt: 'p',
      referenceImages: images,
      settings,
      capabilities,
    })
    expect(withTail).toMatchObject({
      firstFrame: 'data:a',
      lastFrame: 'data:b',
      duration: 8,
      aspectRatio: '16:9',
      resolution: '720p',
      generateAudio: true,
    })
    expect(withTail.referenceImages).toBeUndefined()

    const noTail = buildCanvasVideoSubmitInput({
      prompt: 'p',
      referenceImages: images.slice(0, 1),
      disableLastFrame: true,
      settings,
      capabilities,
    })
    expect(noTail.firstFrame).toBe('data:a')
    expect(noTail.lastFrame).toBeUndefined()
  })

  it('sends every connected image as a reference in references mode', () => {
    const many = Array.from({ length: 12 }, (_, i) => `data:${i}`)
    const input = buildCanvasVideoSubmitInput({
      prompt: 'p',
      referenceImages: many,
      settings: {
        model: 'seedance-2-0',
        group: 'g',
        videoReferenceMode: 'references',
        generateAudio: false,
      },
      capabilities,
    })
    expect(input.referenceImages).toEqual(many)
    expect(input.firstFrame).toBeUndefined()
    expect(input.generateAudio).toBe(false)
  })

  it('never uses a last frame or audio flag on models without support', () => {
    const input = buildCanvasVideoSubmitInput({
      prompt: 'p',
      referenceImages: images.slice(0, 1),
      settings: {
        model: 'grok-imagine-video-1.5',
        group: 'g',
        resolution: '1080p',
        videoReferenceMode: 'references',
        generateAudio: true,
      },
      capabilities: {
        ...capabilities,
        family: 'xai',
        maxReferenceImages: 1,
        supportsLastFrame: false,
        supportsAudioToggle: false,
      },
    })
    expect(input).toMatchObject({
      referenceImages: ['data:a'],
      resolution: '1080p',
    })
    expect(input.firstFrame).toBeUndefined()
    expect(input.lastFrame).toBeUndefined()
    expect(input.generateAudio).toBeUndefined()
  })

  it('forwards seed, negativePrompt, and cameraControl only when supported', () => {
    const supported = buildCanvasVideoSubmitInput({
      prompt: 'drone orbit shot',
      referenceImages: [],
      settings: {
        model: 'kling-v2',
        group: 'g',
        seed: 1234,
        negativePrompt: ' blur, artifacts ',
        cameraControl: 'orbit_left',
      },
      capabilities: {
        ...capabilities,
        family: 'kling',
        supportsSeed: true,
        supportsNegativePrompt: true,
        supportsCameraControl: true,
      },
    })
    expect(supported.seed).toBe(1234)
    expect(supported.negativePrompt).toBe('blur, artifacts')
    expect(supported.cameraControl).toBe('orbit_left')

    const unsupported = buildCanvasVideoSubmitInput({
      prompt: 'drone orbit shot',
      referenceImages: [],
      settings: {
        model: 'kling-v2',
        group: 'g',
        seed: 1234,
        negativePrompt: 'blur',
        cameraControl: 'orbit_left',
      },
      capabilities,
    })
    expect(unsupported.seed).toBeUndefined()
    expect(unsupported.negativePrompt).toBeUndefined()
    expect(unsupported.cameraControl).toBeUndefined()
  })
})

describe('runCanvasAudioGeneration', () => {
  it('routes MiniMax models with voice_setting metadata', async () => {
    vi.mocked(generateSpeech).mockResolvedValue(
      new Blob(['audio'], { type: 'audio/mpeg' })
    )
    vi.mocked(uploadPlaygroundAsset).mockResolvedValue({
      id: 77,
      user_id: 1,
      url: '/api/playground/assets/77/content',
      kind: 'audio',
      name: 'canvas-audio.mp3',
      mime: 'audio/mpeg',
      size: 5,
      created_at: 1700000000,
    })

    const result = await runCanvasAudioGeneration({
      text: 'Xin chào Việt Nam',
      settings: {
        model: 'speech-2.8-hd',
        group: 'default',
        audioVoice: 'Vietnamese_kindhearted_girl',
        audioEmotion: 'happy',
        audioSpeed: '1.1',
      },
    })

    expect(result).toEqual({
      url: '/api/playground/assets/77/content',
      assetId: 77,
    })
    expect(generateSpeech).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'speech-2.8-hd',
        voiceId: 'Vietnamese_kindhearted_girl',
        metadata: {
          voice_setting: expect.objectContaining({
            voice_id: 'Vietnamese_kindhearted_girl',
            speed: 1.1,
            emotion: 'happy',
          }),
        },
      })
    )
  })

  it('routes ElevenLabs speech, sound effects, and music natively', async () => {
    vi.mocked(synthesizeSpeech).mockResolvedValue(
      new Blob(['tts'], { type: 'audio/mpeg' })
    )
    vi.mocked(generateSoundEffect).mockResolvedValue(
      new Blob(['sfx'], { type: 'audio/mpeg' })
    )
    vi.mocked(composeMusic).mockResolvedValue(
      new Blob(['music'], { type: 'audio/mpeg' })
    )
    vi.mocked(uploadPlaygroundAsset).mockResolvedValue({
      id: 88,
      user_id: 1,
      url: '/api/playground/assets/88/content',
      kind: 'audio',
      name: 'canvas-audio.mp3',
      mime: 'audio/mpeg',
      size: 3,
      created_at: 1700000000,
    })

    await runCanvasAudioGeneration({
      text: 'Hello',
      settings: { model: 'eleven_v3', group: 'g' },
    })
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1)

    await runCanvasAudioGeneration({
      text: 'Thunder storm',
      settings: { model: 'eleven_text_to_sound_v2', group: 'g' },
    })
    expect(generateSoundEffect).toHaveBeenCalledTimes(1)

    await runCanvasAudioGeneration({
      text: 'Upbeat lo-fi beat',
      settings: { model: 'music_v1', group: 'g' },
    })
    expect(composeMusic).toHaveBeenCalledTimes(1)
  })
})
