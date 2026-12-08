import { describe, expect, it } from 'vitest'

import { DEFAULT_STUDIO_SETTINGS } from '@/features/playground/lib/storage/store-migration'

import {
  applyRunParamsToSettings,
  parseRunParams,
  parseRunTags,
  runToSummary,
} from './runs'

describe('playground run recipe helpers', () => {
  it('parses params_json objects and rejects invalid or non-object payloads', () => {
    expect(parseRunParams(undefined)).toBeNull()
    expect(parseRunParams('')).toBeNull()
    expect(parseRunParams('{bad-json')).toBeNull()
    expect(parseRunParams('[1,2,3]')).toBeNull()
    expect(
      parseRunParams(
        '{"aspectRatio":"16:9","seed":42,"cameraControl":"pan_left"}'
      )
    ).toEqual({
      aspectRatio: '16:9',
      seed: 42,
      cameraControl: 'pan_left',
    })
  })

  it('parses tags JSON arrays safely', () => {
    expect(parseRunTags(undefined)).toEqual([])
    expect(parseRunTags('invalid')).toEqual([])
    expect(parseRunTags('["hero","studio",123]')).toEqual(['hero', 'studio'])
  })

  it('applies stored image, video, and audio recipe params back onto studio settings', () => {
    const imageSettings = applyRunParamsToSettings(
      'image',
      {
        size: '1024x1536',
        aspectRatio: '3:4',
        quality: 'high',
        seed: 777,
        negativePrompt: 'blurry, lowres',
      },
      DEFAULT_STUDIO_SETTINGS
    )
    expect(imageSettings.imageSize).toBe('1024x1536')
    expect(imageSettings.imageAspectRatio).toBe('3:4')
    expect(imageSettings.imageQuality).toBe('high')
    expect(imageSettings.imageSeed).toBe(777)
    expect(imageSettings.imageNegativePrompt).toBe('blurry, lowres')

    const videoSettings = applyRunParamsToSettings(
      'video',
      {
        aspectRatio: '9:16',
        resolution: '1080p',
        duration: 8,
        seed: 123,
        watermark: true,
        negativePrompt: 'watermark, shaky camera',
        cameraControl: 'zoom_in',
      },
      DEFAULT_STUDIO_SETTINGS
    )
    expect(videoSettings.videoAspectRatio).toBe('9:16')
    expect(videoSettings.videoResolution).toBe('1080p')
    expect(videoSettings.videoDuration).toBe(8)
    expect(videoSettings.videoSeed).toBe(123)
    expect(videoSettings.videoWatermark).toBe(true)
    expect(videoSettings.videoNegativePrompt).toBe('watermark, shaky camera')
    expect(videoSettings.videoCameraControl).toBe('zoom_in')

    const audioSettings = applyRunParamsToSettings(
      'audio',
      {
        audioTool: 'speech',
        voice: 'English_CalmWoman',
        speed: 1.15,
        format: 'wav',
        emotion: 'happy',
        pitch: 2,
        volume: 1.5,
        languageBoost: 'Vietnamese',
      },
      DEFAULT_STUDIO_SETTINGS
    )
    expect(audioSettings.minimaxVoiceId).toBe('English_CalmWoman')
    expect(audioSettings.speed).toBe(1.15)
    expect(audioSettings.audioFormat).toBe('wav')
    expect(audioSettings.minimaxEmotion).toBe('happy')
    expect(audioSettings.minimaxPitch).toBe(2)
    expect(audioSettings.minimaxVolume).toBe(1.5)
    expect(audioSettings.minimaxLanguageBoost).toBe('Vietnamese')
  })

  it('converts server PlaygroundRun into StudioRunSummary with metadata fields', () => {
    const summary = runToSummary({
      id: 42,
      modality: 'video',
      model: 'kling-v2',
      prompt: 'Drone pan over misty rice terraces',
      result_url: 'https://cdn.example/video.mp4',
      task_id: 'task_99',
      quota: 0,
      batch_id: 'batch_abc',
      params_json: '{"cameraControl":"pan_left"}',
      favorite: true,
      tags: '["landscape","featured"]',
      folder: 'campaigns',
      created_at: 1700000000,
    })

    expect(summary).toEqual({
      id: 42,
      model: 'kling-v2',
      prompt: 'Drone pan over misty rice terraces',
      resultUrl: 'https://cdn.example/video.mp4',
      assetId: undefined,
      taskId: 'task_99',
      batchId: 'batch_abc',
      paramsJson: '{"cameraControl":"pan_left"}',
      favorite: true,
      tags: ['landscape', 'featured'],
      folder: 'campaigns',
      createdAt: 1700000000000,
    })
  })
})
