import type { CreateTool } from '../constants'

export type PromptPreset = {
  id: string
  labelKey: string
  snippet: string
}

export type PromptPresetModality = Extract<CreateTool, 'image' | 'video'>

export const PROMPT_PRESETS_BY_MODALITY: Record<
  PromptPresetModality,
  readonly PromptPreset[]
> = {
  image: [
    {
      id: 'cinematic',
      labelKey: 'Cinematic',
      snippet: 'cinematic lighting, shallow depth of field, 35mm film grain',
    },
    {
      id: 'photorealistic',
      labelKey: 'Photorealistic',
      snippet: 'photorealistic, ultra detailed, natural lighting, 8k',
    },
    {
      id: 'studio-product',
      labelKey: 'Studio Product',
      snippet:
        'studio product photography, softbox lighting, clean seamless backdrop',
    },
    {
      id: 'editorial-fashion',
      labelKey: 'Editorial Fashion',
      snippet: 'editorial fashion shoot, dramatic key light, tailored textures',
    },
    {
      id: '3d-isometric',
      labelKey: '3D Isometric',
      snippet:
        '3D isometric render, clay and glass materials, soft ambient occlusion',
    },
    {
      id: 'anime-key-visual',
      labelKey: 'Anime Key Visual',
      snippet:
        'anime key visual, vibrant cel shading, atmospheric volumetric light',
    },
    {
      id: 'architectural',
      labelKey: 'Architectural',
      snippet:
        'architectural photography, crisp geometric lines, natural daylight',
    },
    {
      id: 'golden-hour',
      labelKey: 'Golden Hour',
      snippet:
        'golden hour warm sunlight, long atmospheric shadows, subtle bloom',
    },
  ],
  video: [
    {
      id: 'slow-push-in',
      labelKey: 'Slow Push-In',
      snippet: 'slow smooth camera push-in, steady gimbal motion',
    },
    {
      id: 'drone-orbit',
      labelKey: 'Drone Orbit',
      snippet: 'aerial drone orbit shot, sweeping panoramic reveal',
    },
    {
      id: 'handheld-tracking',
      labelKey: 'Handheld Tracking',
      snippet: 'dynamic handheld tracking shot, realistic motion blur',
    },
    {
      id: 'rack-focus',
      labelKey: 'Rack Focus',
      snippet: 'shallow depth of field rack focus transition',
    },
    {
      id: 'time-lapse',
      labelKey: 'Time-Lapse',
      snippet: 'smooth motion time-lapse, shifting light and clouds',
    },
    {
      id: 'macro-reveal',
      labelKey: 'Macro Reveal',
      snippet: 'extreme close-up macro reveal, crisp surface textures',
    },
    {
      id: 'dolly-zoom',
      labelKey: 'Dolly Zoom',
      snippet: 'cinematic dolly zoom, dramatic foreground separation',
    },
  ],
}

export function isPromptPresetModality(
  modality: CreateTool
): modality is PromptPresetModality {
  return modality === 'image' || modality === 'video'
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildSnippetMatcher(snippet: string, global = false): RegExp | null {
  const trimmed = snippet.trim()
  if (!trimmed) return null
  const pattern = escapeRegExp(trimmed).replaceAll(/\s+/g, '\\s+')
  return new RegExp(`(?:^|,)\\s*${pattern}\\s*(?=,|$)`, global ? 'gi' : 'i')
}

export function hasPresetApplied(prompt: string, snippet: string): boolean {
  const matcher = buildSnippetMatcher(snippet)
  if (!matcher) return false
  return matcher.test(prompt)
}

export function togglePresetInPrompt(prompt: string, snippet: string): string {
  const normalizedSnippet = snippet.trim()
  if (!normalizedSnippet) return prompt

  const removeMatcher = buildSnippetMatcher(normalizedSnippet, true)
  if (removeMatcher && removeMatcher.test(prompt)) {
    removeMatcher.lastIndex = 0
    return prompt
      .replaceAll(removeMatcher, '')
      .replaceAll(/,\s*,+/g, ',')
      .replaceAll(/^\s*,\s*|\s*,\s*$/g, '')
      .replaceAll(/\s{2,}/g, ' ')
      .trim()
  }

  const base = prompt.replaceAll(/[\s,]+$/g, '').trim()
  return base ? `${base}, ${normalizedSnippet}` : normalizedSnippet
}
