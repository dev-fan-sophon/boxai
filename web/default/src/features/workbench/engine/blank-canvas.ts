import { DEFAULT_VIEWPORT } from '../store/canvas-store'
import type { CanvasDocument } from '../types'

export function blankCanvasDocument(): CanvasDocument {
  return {
    nodes: [],
    connections: [],
    viewport: DEFAULT_VIEWPORT,
    backgroundMode: 'lines',
    experienceMode: 'professional',
  }
}
