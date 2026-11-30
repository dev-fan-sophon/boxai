import { describe, expect, it } from 'vitest'

import {
  buildImageGenerationRequestBody,
  imageQualityLabelKey,
  isPlaygroundImageModel,
  normalizeImageCount,
  normalizeImageGenerationSettings,
  normalizeImageQuality,
  normalizeImageSize,
  PLAYGROUND_IMAGE_MODEL,
} from './image-request-schema'

describe('isPlaygroundImageModel', () => {
  it.each([
    'gpt-image-2',
    'GPT-IMAGE-2',
    'openai/gpt-image-2',
    'gpt-image-2-mini',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
    'openai/gpt-image-2.5-flare',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
    'openai/gpt-image-2.6-sunburst',
    'grok-imagine-image',
    'grok-imagine-image-pro',
    'grok-2-image-1212',
    'xai/grok-imagine-image',
    'gemini-3-pro-image',
    'gemini-3.1-flash-lite-image',
    'google/gemini-3.1-flash-image',
    'doubao-seedream-5-0-flash-260915',
    'qwen-image-2.1-turbo',
  ])('accepts %s', (model) => {
    expect(isPlaygroundImageModel(model)).toBe(true)
  })

  it.each([
    'gpt-image-1',
    'gpt-image-1.5',
    'gpt-image-25',
    'gpt-image-2.6-unknown',
    'chatgpt-image-latest',
    'dall-e-3',
    'dall-e-2',
    'flux-pro',
    'imagen-3',
    'grok-imagine-video',
    'gemini-2.5-flash',
    'doubao-seedream-5-5-261028',
    'qwen-image-3.0-pro',
    '',
  ])('rejects %s', (model) => {
    expect(isPlaygroundImageModel(model)).toBe(false)
  })
})

describe('normalizeImageQuality', () => {
  it('keeps official GPT Image qualities', () => {
    expect(normalizeImageQuality('auto')).toBe('auto')
    expect(normalizeImageQuality('low')).toBe('low')
    expect(normalizeImageQuality('medium')).toBe('medium')
    expect(normalizeImageQuality('high')).toBe('high')
  })

  it('keeps the GPT Image 2.5 xhigh and max tiers', () => {
    expect(normalizeImageQuality('xhigh')).toBe('xhigh')
    expect(normalizeImageQuality('MAX')).toBe('max')
  })

  it('clamps obsolete localStorage values onto GPT Image enums', () => {
    expect(normalizeImageQuality('standard')).toBe('medium')
    expect(normalizeImageQuality('hd')).toBe('high')
    expect(normalizeImageQuality('ultra')).toBe('auto')
  })
})

describe('normalizeImageSize', () => {
  it('keeps GPT Image sizes', () => {
    expect(normalizeImageSize('1024x1024')).toBe('1024x1024')
    expect(normalizeImageSize('1536x1024')).toBe('1536x1024')
    expect(normalizeImageSize('1024x1536')).toBe('1024x1536')
    expect(normalizeImageSize('auto')).toBe('auto')
  })

  it('clamps obsolete sizes', () => {
    expect(normalizeImageSize('256x256')).toBe('1024x1024')
    expect(normalizeImageSize('1024x1792')).toBe('1024x1536')
    expect(normalizeImageSize('1792x1024')).toBe('1536x1024')
  })
})

describe('normalizeImageCount', () => {
  it('clamps to 1–4', () => {
    expect(normalizeImageCount(0)).toBe(1)
    expect(normalizeImageCount(99)).toBe(10)
    expect(normalizeImageCount(2.7)).toBe(3)
  })
})

describe('normalizeImageGenerationSettings', () => {
  it('migrates a full legacy studio blob', () => {
    expect(
      normalizeImageGenerationSettings({
        imageCount: 40,
        imageSize: '1792x1024',
        imageQuality: 'standard',
      })
    ).toEqual({
      imageCount: 10,
      imageSize: '1536x1024',
      imageQuality: 'medium',
    })
  })
})

describe('buildImageGenerationRequestBody', () => {
  it('emits GPT Image enums for gpt-image-2', () => {
    expect(
      buildImageGenerationRequestBody({
        model: PLAYGROUND_IMAGE_MODEL,
        group: 'default',
        prompt: 'a cat',
        settings: {
          imageCount: 2,
          imageSize: '1024x1536',
          imageQuality: 'high',
        },
      })
    ).toEqual({
      model: 'gpt-image-2',
      group: 'default',
      prompt: 'a cat',
      n: 2,
      size: '1024x1536',
      quality: 'high',
    })
  })

  it('uses the same GPT-format body for grok-imagine-image', () => {
    expect(
      buildImageGenerationRequestBody({
        model: 'grok-imagine-image',
        group: 'default',
        prompt: 'a fox',
        settings: {
          imageCount: 1,
          imageSize: '1024x1024',
          imageQuality: 'medium',
        },
      })
    ).toEqual({
      model: 'grok-imagine-image',
      group: 'default',
      prompt: 'a fox',
      n: 1,
      size: '1024x1024',
      quality: 'medium',
    })
  })

  it('strips vendor prefixes on the wire model', () => {
    const body = buildImageGenerationRequestBody({
      model: 'openai/gpt-image-2',
      group: 'auto',
      prompt: 'sunset',
      settings: {
        imageCount: 1,
        imageSize: '1024x1024',
        imageQuality: 'auto',
      },
    })
    expect(body.model).toBe('gpt-image-2')
  })

  it('never emits obsolete quality tokens from legacy settings', () => {
    const body = buildImageGenerationRequestBody({
      model: 'gpt-image-2',
      group: 'auto',
      prompt: 'sunset',
      settings: {
        imageCount: 1,
        imageSize: '1024x1024',
        imageQuality: 'standard',
      },
    })
    expect(body.quality).toBe('medium')
  })

  it('sends xhigh/max only through a capability contract', () => {
    const body = buildImageGenerationRequestBody({
      model: 'gpt-image-2',
      group: 'auto',
      prompt: 'sunset',
      settings: { imageCount: 1, imageSize: '1024x1024', imageQuality: 'max' },
    })
    expect(body.quality).toBe('auto')
  })

  it('rejects models outside the image allowlist', () => {
    for (const model of ['gpt-image-1', 'dall-e-3', 'flux-pro', 'imagen-3']) {
      expect(() =>
        buildImageGenerationRequestBody({
          model,
          group: 'default',
          prompt: 'a cat',
          settings: {},
        })
      ).toThrow(/Gemini image models/)
    }
  })

  it('attaches all unique reference images while preserving the primary image', () => {
    const body = buildImageGenerationRequestBody({
      model: 'gpt-image-2',
      group: 'default',
      prompt: 'edit this',
      settings: { imageCount: 1, imageSize: 'auto', imageQuality: 'auto' },
      referenceImage: 'data:image/png;base64,abc',
      referenceImages: [
        'data:image/png;base64,def',
        'data:image/png;base64,abc',
      ],
    })
    expect(body.image).toBe('data:image/png;base64,abc')
    expect(body.images).toEqual([
      'data:image/png;base64,abc',
      'data:image/png;base64,def',
    ])
  })

  it('sends six Image 2.6 references without duplicating the first in image', () => {
    const references = ['a', 'b', 'c', 'd', 'e', 'f'].map(
      (id) => `https://media.test/${id}.png`
    )
    const body = buildImageGenerationRequestBody({
      model: 'gpt-image-2.6-flare',
      group: 'default',
      prompt: 'Combine all six references',
      settings: {},
      referenceImage: references[0],
      referenceImages: references,
    })
    expect(body.images).toEqual(references)
    expect(body.image).toBeUndefined()
  })
})

describe('imageQualityLabelKey', () => {
  it.each([
    ['auto', 'Auto'],
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['xhigh', 'Extra high'],
    ['max', 'Max'],
    ['ultra', 'ultra'],
  ])('labels %s as %s', (quality, key) => {
    expect(imageQualityLabelKey(quality)).toBe(key)
  })
})
