import {
  CanvasNodeType,
  type CanvasConnection,
  type CanvasNodeData,
} from '../types'

export type CanvasWorkflowPlan = {
  stages: string[][]
  skippedCycleNodeIds: string[]
  totalRunnable: number
}

function isRunnableWorkflowNode(node: CanvasNodeData): boolean {
  if (node.metadata?.batchRootId) return false
  return (
    node.type === CanvasNodeType.Image ||
    node.type === CanvasNodeType.Video ||
    node.type === CanvasNodeType.Audio
  )
}

function compareWorkflowNodes(a: CanvasNodeData, b: CanvasNodeData): number {
  if (a.position.x !== b.position.x) return a.position.x - b.position.x
  if (a.position.y !== b.position.y) return a.position.y - b.position.y
  return a.id.localeCompare(b.id)
}

/**
 * Topologically orders runnable canvas nodes (Image, Video, Audio) into
 * sequential execution stages so upstream outputs finish before downstream
 * steps begin. Traverses across intermediate non-generation nodes (Note,
 * Script, Config) while staying safe under cycles.
 */
export function planCanvasWorkflowStages(
  nodes: CanvasNodeData[],
  connections: CanvasConnection[],
  filterNodeIds?: string[]
): CanvasWorkflowPlan {
  const filterSet =
    filterNodeIds && filterNodeIds.length > 0 ? new Set(filterNodeIds) : null
  const nodeById = new Map<string, CanvasNodeData>()
  const runnableById = new Map<string, CanvasNodeData>()

  for (const node of nodes) {
    nodeById.set(node.id, node)
    if (!isRunnableWorkflowNode(node)) continue
    if (filterSet && !filterSet.has(node.id)) continue
    runnableById.set(node.id, node)
  }

  if (runnableById.size === 0) {
    return { stages: [], skippedCycleNodeIds: [], totalRunnable: 0 }
  }

  const rawOutgoing = new Map<string, string[]>()
  for (const conn of connections) {
    if (!nodeById.has(conn.fromNodeId) || !nodeById.has(conn.toNodeId)) continue
    const list = rawOutgoing.get(conn.fromNodeId)
    if (list) list.push(conn.toNodeId)
    else rawOutgoing.set(conn.fromNodeId, [conn.toNodeId])
  }

  const dependents = new Map<string, Set<string>>()
  const inDegree = new Map<string, number>()
  for (const id of runnableById.keys()) {
    dependents.set(id, new Set())
    inDegree.set(id, 0)
  }

  // Resolve each runnable node's nearest runnable descendants, bridging across
  // non-generation nodes (e.g. Image -> Note -> Video) without looping on cycles.
  for (const sourceId of runnableById.keys()) {
    const visited = new Set<string>([sourceId])
    const queue = [...(rawOutgoing.get(sourceId) ?? [])]
    while (queue.length > 0) {
      const targetId = queue.shift()
      if (!targetId || visited.has(targetId)) continue
      visited.add(targetId)
      if (runnableById.has(targetId)) {
        const edgeSet = dependents.get(sourceId)
        if (edgeSet && !edgeSet.has(targetId)) {
          edgeSet.add(targetId)
          inDegree.set(targetId, (inDegree.get(targetId) ?? 0) + 1)
        }
        continue
      }
      for (const nextId of rawOutgoing.get(targetId) ?? []) {
        if (!visited.has(nextId)) queue.push(nextId)
      }
    }
  }

  const sortIds = (ids: Iterable<string>): string[] =>
    [...ids].sort((leftId, rightId) => {
      const left = runnableById.get(leftId)
      const right = runnableById.get(rightId)
      if (!left || !right) return leftId.localeCompare(rightId)
      return compareWorkflowNodes(left, right)
    })

  const stages: string[][] = []
  const processed = new Set<string>()
  let ready = sortIds(
    [...inDegree.entries()]
      .filter(([, degree]) => degree === 0)
      .map(([id]) => id)
  )

  while (ready.length > 0) {
    stages.push(ready)
    const nextReady = new Set<string>()
    for (const currentId of ready) {
      processed.add(currentId)
      for (const depId of dependents.get(currentId) ?? []) {
        const remaining = (inDegree.get(depId) ?? 0) - 1
        inDegree.set(depId, remaining)
        if (remaining === 0) nextReady.add(depId)
      }
    }
    ready = sortIds(nextReady)
  }

  const skippedCycleNodeIds = sortIds(
    [...runnableById.keys()].filter((id) => !processed.has(id))
  )

  return {
    stages,
    skippedCycleNodeIds,
    totalRunnable: runnableById.size,
  }
}
