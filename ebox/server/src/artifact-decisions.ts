import { act, allowedActions, boxOf, canSeeTask, findTask, followUpSpace, missingFor } from './box.ts'
import type { BoxDefinition } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { startHandover } from './handover.ts'
import { getSpace } from './spaces.ts'
import { db } from './store.ts'

export class ArtifactProblem extends Error {}

export type Decision = {
  spaceId: string
  number: number
  title: string
  taskVersion: number
  boxVersion: number
  stale?: boolean
  /** The Box's agreed wording of its labels in other languages, added when a person reads the decision. */
  translations?: BoxDefinition['translations']
  actions: {
    id: string
    label: string
    to: string
    note: boolean
    missing: string[]
    then?: { id: string; name: string } | null
    handover?: string
    allowed?: boolean
    for?: string
  }[]
}

/** Only IDs come from the agent. Labels, destinations and versions come from the current task. */
export function bindDecision(threadId: string, ids: string[]): Decision {
  if (!Array.isArray(ids) || !ids.length || ids.length > 10 || new Set(ids).size !== ids.length) {
    throw new ArtifactProblem('boxActions needs 1 to 10 distinct action IDs')
  }
  const task = findTask(threadId)
  if (!task) throw new ArtifactProblem('boxActions needs a Space task')
  const space = db().prepare('SELECT id, workspace_id FROM spaces WHERE id = ? AND archived = 0').get(task.space_id) as
    | { id: string; workspace_id: number }
    | undefined
  if (!space) throw new ArtifactProblem('Space not found')
  const { version, definition } = boxOf(space.id)
  const actions = ids.map((id) => {
    const action = definition.actions.find((item) => item.id === id && item.from.includes(task.stage))
    if (!action) throw new ArtifactProblem('use action IDs from get_task for the current stage')
    const target = action.then && followUpSpace(space, action.then)
    const person = action.handover && task.fields[action.handover]
    return {
      id,
      label: action.label,
      to: definition.stages.find((stage) => stage.id === action.to)!.label,
      note: !!action.note,
      missing: missingFor(definition, task, action),
      then: target ? { id: target.id, name: target.name } : action.then ? null : undefined,
      handover: person && typeof person === 'object' && 'id' in person ? person.name : undefined,
    }
  })
  return { spaceId: space.id, number: task.number, title: task.title, taskVersion: task.version, boxVersion: version, actions }
}

/** A template may point to a different follow-up Space even when the Box and task are unchanged. */
export function decisionFor(threadId: string, decision: Decision, user: GatewayUser): Decision {
  const task = findTask(threadId)
  if (!task || task.space_id !== decision.spaceId || task.number !== decision.number || task.version !== decision.taskVersion || task.title !== decision.title) {
    return { ...decision, stale: true }
  }
  const space = getSpace(user, task.space_id)
  const { version, definition } = boxOf(space.id)
  if (version !== decision.boxVersion || !canSeeTask(user, space, task, definition)) return { ...decision, stale: true }
  const allowed = allowedActions(user, space, task, definition)
  const actions = decision.actions.map((item) => {
    const action = allowed.find((candidate) => candidate.id === item.id)
    const target = action?.then && followUpSpace(space, action.then)
    const sameTarget = target?.id === item.then?.id && target?.name === item.then?.name
    return { ...item, allowed: !!action && sameTarget, for: action?.for }
  })
  return { ...decision, translations: definition.translations, actions }
}

/** Called under the artifact response transaction. act rechecks roles, conditions, fields and notes. */
export function takeDecision(threadId: string, decision: Decision, user: GatewayUser, id: unknown, note: unknown) {
  const selected = decision.actions.find((item) => item.id === id)
  if (!selected) throw new ArtifactProblem('action not offered by this decision')
  const task = findTask(threadId)
  if (!task || task.space_id !== decision.spaceId || task.number !== decision.number || task.title !== decision.title) {
    throw new ArtifactProblem('the task changed since this decision')
  }
  const space = getSpace(user, task.space_id)
  const { definition, version } = boxOf(space.id)
  if (version !== decision.boxVersion || !canSeeTask(user, space, task, definition)) throw new ArtifactProblem('the Box changed since this decision')
  const action = definition.actions.find((item) => item.id === selected.id)!
  const target = action.then && followUpSpace(space, action.then)
  if (target?.id !== selected.then?.id || target?.name !== selected.then?.name) throw new ArtifactProblem('the follow-up Space changed')
  const next = act(user, space, task, action.id, decision.taskVersion, note)
  const leaving = action.handover && next.fields[action.handover]
  if (leaving && typeof leaving === 'object' && 'id' in leaving) {
    startHandover(space.workspace_id, { id: user.id, name: user.username, admin: true }, leaving, `#${next.number} ${next.title}`)
  }
  return { task: next, label: action.label, summary: `${action.label} → ${selected.to} · #${next.number} ${next.title}` }
}
