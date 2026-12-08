import { describe, expect, it } from 'vitest'

import {
  inferFallbackAudioCapabilities,
  parseAudioCapabilities,
} from './audio-capabilities'

describe('audio capabilities inference and normalization', () => {
  it('infers MiniMax speech capabilities with emotion, pitch, volume, and language boost', () => {
    const caps = inferFallbackAudioCapabilities('speech-2.8-hd')
    expect(caps).not.toBeNull()
    if (!caps) return
    expect(caps.family).toBe('minimax')
    expect(caps.tool).toBe('speech')
    expect(caps.nativeElevenLabs).toBe(false)
    expect(caps.supportsEmotion).toBe(true)
    expect(caps.supportsPitch).toBe(true)
    expect(caps.supportsVolume).toBe(true)
    expect(caps.supportsLanguageBoost).toBe(true)
    expect(caps.maxChars).toBe(10_000)
    expect(caps.voices.length).toBeGreaterThan(0)
  })

  it('infers ElevenLabs v3 dialogue support and timestamps', () => {
    const caps = inferFallbackAudioCapabilities('eleven_v3')
    expect(caps).not.toBeNull()
    if (!caps) return
    expect(caps.family).toBe('elevenlabs')
    expect(caps.tool).toBe('speech')
    expect(caps.nativeElevenLabs).toBe(true)
    expect(caps.supportsDialogue).toBe(true)
    expect(caps.supportsTimestamps).toBe(true)
    expect(caps.maxChars).toBe(5_000)
  })

  it('infers OpenAI gpt-4o-mini-tts instructions support', () => {
    const caps = inferFallbackAudioCapabilities('gpt-4o-mini-tts')
    expect(caps).not.toBeNull()
    if (!caps) return
    expect(caps.family).toBe('openai')
    expect(caps.tool).toBe('speech')
    expect(caps.nativeElevenLabs).toBe(false)
    expect(caps.supportsInstructions).toBe(true)
    expect(caps.maxChars).toBe(4_096)
  })

  it('infers Whisper and GPT-4o transcribe models as non-native transcribe tool', () => {
    for (const model of ['whisper-1', 'gpt-4o-transcribe']) {
      const caps = inferFallbackAudioCapabilities(model)
      expect(caps).not.toBeNull()
      if (!caps) return
      expect(caps.family).toBe('openai')
      expect(caps.tool).toBe('transcribe')
      expect(caps.nativeElevenLabs).toBe(false)
    }
  })

  it('normalizes authoritative server audio capability payloads', () => {
    const caps = parseAudioCapabilities({
      family: 'minimax',
      tool: 'speech',
      nativeElevenLabs: false,
      supportsEmotion: false,
      supportsPitch: true,
      supportsVolume: true,
      supportsLanguageBoost: true,
      maxChars: 8000,
      voices: [{ id: 'custom_voice', name: 'Custom Voice', language: 'vi' }],
      formats: ['mp3', 'wav'],
    })
    expect(caps).not.toBeNull()
    if (!caps) return
    expect(caps.family).toBe('minimax')
    expect(caps.supportsEmotion).toBe(false)
    expect(caps.supportsPitch).toBe(true)
    expect(caps.maxChars).toBe(8000)
    expect(caps.voices).toEqual([
      { id: 'custom_voice', name: 'Custom Voice', language: 'vi' },
    ])
    expect(caps.formats).toEqual(['mp3', 'wav'])
  })
})
