import type { BoxAction, BoxDefinition, BoxTask } from '../api'

/** Mirrors decideBox: stage IDs survive renames; only dropped stages move. */
export function stageMoves(before: BoxDefinition, after: BoxDefinition, tasks: Pick<BoxTask, 'stage'>[]) {
  const kept = new Set(after.stages.map((stage) => stage.id))
  const first = after.stages[0]
  const closed = after.stages.find((stage) => stage.final) ?? first
  const counts = new Map<string, number>()
  for (const { stage } of tasks) {
    if (stage !== 'draft' && !kept.has(stage)) counts.set(stage, (counts.get(stage) ?? 0) + 1)
  }
  return Array.from(counts, ([id, count]) => {
    const from = before.stages.find((stage) => stage.id === id)
    return { from: from?.label ?? id, to: (from?.final ? closed : first).label, count }
  })
}

/** Pair by ID, not translated label or array position. Inserting one item isn't a reorder. */
export function pairItems<T extends { id: string }>(before: T[], after: T[]) {
  const live = new Map(before.map((item) => [item.id, item]))
  const draft = new Map(after.map((item) => [item.id, item]))
  const shared = after.filter(({ id }) => live.has(id))
  return {
    reordered: before.filter(({ id }) => draft.has(id)).some(({ id }, i) => shared[i].id !== id),
    pairs: Array.from(new Set([...live.keys(), ...draft.keys()]), (id) => ({ before: live.get(id), after: draft.get(id) })),
  }
}

/** Conditions, eligible people and evidence are independent changes, even on the same step. */
export function ruleParts(action: BoxAction) {
  const condition = action.if
  return {
    label: action.label,
    route: { from: action.from.toSorted(), to: action.to },
    condition: condition && 'values' in condition ? { ...condition, values: condition.values.toSorted() } : condition,
    roles: action.by.toSorted(),
    needs: { fields: (action.requires ?? []).toSorted(), note: !!action.note },
    followUp: action.then,
    handover: action.handover,
  }
}
