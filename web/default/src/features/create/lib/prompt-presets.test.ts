import { describe, expect, it } from 'vitest'

import {
  hasPresetApplied,
  PROMPT_PRESETS_BY_MODALITY,
  togglePresetInPrompt,
} from './prompt-presets'

describe('prompt presets', () => {
  const cinematic = PROMPT_PRESETS_BY_MODALITY.image[0].snippet

  it('adds preset snippet cleanly to empty and existing prompts', () => {
    expect(togglePresetInPrompt('', cinematic)).toBe(cinematic)
    expect(togglePresetInPrompt('A red panda', cinematic)).toBe(
      `A red panda, ${cinematic}`
    )
    expect(togglePresetInPrompt('A red panda,  ', cinematic)).toBe(
      `A red panda, ${cinematic}`
    )
    expect(hasPresetApplied(`A red panda, ${cinematic}`, cinematic)).toBe(true)
  })

  it('removes preset snippet case-insensitively without stray commas', () => {
    const applied = `Portrait of an architect, ${cinematic.toUpperCase()}, moody shadows`
    expect(hasPresetApplied(applied, cinematic)).toBe(true)
    expect(togglePresetInPrompt(applied, cinematic)).toBe(
      'Portrait of an architect, moody shadows'
    )

    const onlyPreset = togglePresetInPrompt(cinematic, cinematic)
    expect(onlyPreset).toBe('')
    expect(hasPresetApplied(onlyPreset, cinematic)).toBe(false)

    const atStart = togglePresetInPrompt(`${cinematic}, outdoors`, cinematic)
    expect(atStart).toBe('outdoors')
  })

  it('toggles back and forth idempotently', () => {
    const start = 'Minimalist ceramic vase on oak table'
    const once = togglePresetInPrompt(start, cinematic)
    expect(hasPresetApplied(once, cinematic)).toBe(true)
    const twice = togglePresetInPrompt(once, cinematic)
    expect(twice).toBe(start)
    expect(hasPresetApplied(twice, cinematic)).toBe(false)
  })
})
