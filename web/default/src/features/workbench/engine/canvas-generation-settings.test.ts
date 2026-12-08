import { describe, expect, it } from 'vitest'

import { CanvasNodeType, type CanvasNodeData } from '../types'
import { resolveGenerationSettings } from './canvas-generation-settings'

const node = (
  id: string,
  metadata: CanvasNodeData['metadata']
): CanvasNodeData => ({
  id,
  title: id,
  type: CanvasNodeType.Audio,
  position: { x: 0, y: 0 },
  width: 1,
  height: 1,
  metadata,
})

describe('resolveGenerationSettings', () => {
  it('keeps explicit zero-like values and lets node settings override presets', () => {
    const preset = node('preset', {
      model: 'preset',
      count: 2,
      audioSpeed: '1.5',
    })
    const target = node('target', {
      model: 'node',
      count: 0,
      audioSpeed: '0',
      audioInstructions: '',
    })
    expect(
      resolveGenerationSettings(target, [preset, target], 'preset')
    ).toMatchObject({ model: 'node', count: 0, audioSpeed: '0' })
  })

  it('inherits and overrides capability fields including seed, negativePrompt, cameraControl, and background', () => {
    const preset = node('preset', {
      model: 'kling-v2',
      seed: 42,
      negativePrompt: 'blurry',
      cameraControl: 'pan_left',
      background: 'transparent',
    })
    const target = node('target', {
      seed: 0,
      cameraControl: 'zoom_in',
    })
    expect(
      resolveGenerationSettings(target, [preset, target], 'preset')
    ).toMatchObject({
      model: 'kling-v2',
      seed: 0,
      negativePrompt: 'blurry',
      cameraControl: 'zoom_in',
      background: 'transparent',
    })
  })
})
