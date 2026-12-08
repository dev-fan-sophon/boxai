import { describe, expect, it } from 'vitest'

import { deriveModelBadges, formatModelDisplayName } from './model-display'

describe('formatModelDisplayName', () => {
  it('formats common gateway slugs into clean titles with versions intact', () => {
    expect(formatModelDisplayName('gpt-image-1.5')).toBe('GPT Image 1.5')
    expect(formatModelDisplayName('doubao-seedance-2-5')).toBe(
      'Doubao Seedance 2.5'
    )
    expect(formatModelDisplayName('eleven_v3')).toBe('ElevenLabs v3')
    expect(formatModelDisplayName('fal-ai/kling-video-pro')).toBe(
      'Kling Video Pro'
    )
    expect(formatModelDisplayName('')).toBe('')
  })
})

describe('deriveModelBadges', () => {
  it('returns concise capability tags per modality', () => {
    expect(
      deriveModelBadges({ model_name: 'gpt-image-1' } as never, 'image')
    ).toEqual(['Mask', 'Edit'])
    expect(
      deriveModelBadges({ model_name: 'doubao-seedance-2-0' } as never, 'video')
    ).toEqual(['Audio', 'I2V', '1080p'])
    expect(
      deriveModelBadges({ model_name: 'eleven_v3' } as never, 'audio')
    ).toEqual(['TTS', 'Dialogue'])
  })
})
