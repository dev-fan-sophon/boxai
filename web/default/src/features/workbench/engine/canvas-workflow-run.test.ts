import { describe, expect, it } from 'vitest'

import {
  CanvasNodeType,
  type CanvasConnection,
  type CanvasNodeData,
} from '../types'
import { planCanvasWorkflowStages } from './canvas-workflow-run'

function makeNode(
  id: string,
  type: CanvasNodeType,
  x: number,
  y = 0,
  batchRootId?: string
): CanvasNodeData {
  return {
    id,
    type,
    title: id,
    position: { x, y },
    width: 300,
    height: 200,
    ...(batchRootId ? { metadata: { batchRootId } } : {}),
  }
}

function edge(fromNodeId: string, toNodeId: string): CanvasConnection {
  return { id: `${fromNodeId}->${toNodeId}`, fromNodeId, toNodeId }
}

describe('planCanvasWorkflowStages', () => {
  it('orders linear multimodal pipeline and bridges non-runnable intermediate nodes', () => {
    const nodes = [
      makeNode('script', CanvasNodeType.Script, 0),
      makeNode('img', CanvasNodeType.Image, 100),
      makeNode('note', CanvasNodeType.Text, 200),
      makeNode('vid', CanvasNodeType.Video, 300),
    ]
    const connections = [
      edge('script', 'img'),
      edge('img', 'note'),
      edge('note', 'vid'),
    ]

    expect(planCanvasWorkflowStages(nodes, connections)).toEqual({
      stages: [['img'], ['vid']],
      skippedCycleNodeIds: [],
      totalRunnable: 2,
    })
  })

  it('groups independent branches into parallel waves sorted by position', () => {
    const nodes = [
      makeNode('imgB', CanvasNodeType.Image, 200, 10),
      makeNode('imgA', CanvasNodeType.Image, 50, 20),
      makeNode('vid', CanvasNodeType.Video, 400, 0),
      makeNode('aud', CanvasNodeType.Audio, 400, 250),
    ]
    const connections = [
      edge('imgA', 'vid'),
      edge('imgB', 'vid'),
    ]

    expect(planCanvasWorkflowStages(nodes, connections)).toEqual({
      stages: [['imgA', 'imgB', 'aud'], ['vid']],
      skippedCycleNodeIds: [],
      totalRunnable: 4,
    })
  })

  it('respects filtered selection while preserving upstream ordering across unselected intermediates', () => {
    const nodes = [
      makeNode('img1', CanvasNodeType.Image, 0),
      makeNode('img2', CanvasNodeType.Image, 100),
      makeNode('vid', CanvasNodeType.Video, 200),
      makeNode('aud', CanvasNodeType.Audio, 300),
    ]
    const connections = [edge('img1', 'img2'), edge('img2', 'vid')]

    expect(
      planCanvasWorkflowStages(nodes, connections, ['vid', 'img1'])
    ).toEqual({
      stages: [['img1'], ['vid']],
      skippedCycleNodeIds: [],
      totalRunnable: 2,
    })
  })

  it('excludes hidden batch children and safely reports cyclic nodes', () => {
    const nodes = [
      makeNode('root', CanvasNodeType.Image, 0),
      makeNode('child', CanvasNodeType.Image, 50, 0, 'root'),
      makeNode('cyc1', CanvasNodeType.Image, 200),
      makeNode('cyc2', CanvasNodeType.Video, 300),
    ]
    const connections = [
      edge('root', 'cyc1'),
      edge('cyc1', 'cyc2'),
      edge('cyc2', 'cyc1'),
    ]

    expect(planCanvasWorkflowStages(nodes, connections)).toEqual({
      stages: [['root']],
      skippedCycleNodeIds: ['cyc1', 'cyc2'],
      totalRunnable: 3,
    })
  })
})
