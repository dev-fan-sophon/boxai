import { makePlan } from './engine.ts'
import type { Plan, PlanInput } from './engine.ts'

/**
 * A better order of work, looked for on the whole plan: late orders are tried
 * earlier, one place after another, and a change stays only when the orders
 * together are fewer days late. It gives the same answer for the same plan as
 * long as it has time to finish.
 */

const MAX_TRIALS = 240
const MAX_MS = 4000

/** Orders without a date, days late together, orders late: compared in this turn. */
const score = (plan: Plan) => [plan.orders.filter((order) => !order.finish).length, plan.orders.reduce((sum, order) => sum + order.late, 0), plan.orders.filter((order) => order.late > 0).length]
const better = (a: number[], b: number[]) => {
  const at = a.findIndex((value, index) => value !== b[index])
  return at !== -1 && a[at]! < b[at]!
}

export const inSequence = (input: PlanInput, ids: string[]): PlanInput => {
  const place = new Map(ids.map((id, at) => [id, at]))
  return { ...input, orders: input.orders.map((order) => (place.has(order.id) ? { ...order, rank: place.get(order.id)! } : order)) }
}

/** The normal orders in their better turn, or null when nothing helps. Work already running and rush orders keep their place. */
export async function betterSequence(input: PlanInput, plan = makePlan(input)): Promise<string[] | null> {
  const normal = new Set(input.orders.filter((order) => order.turn === 'normal').map((order) => order.id))
  let ids = plan.orders.map((order) => order.id).filter((id) => normal.has(id))
  let best = plan
  let trials = 0
  const until = Date.now() + MAX_MS
  let found = true
  let changed = false
  while (found) {
    found = false
    const late = best.orders.filter((order) => order.late > 0 && normal.has(order.id)).sort((a, b) => b.late - a.late)
    for (const { id } of late) {
      const from = ids.indexOf(id)
      for (let to = from - 1; to >= Math.max(0, from - 15); to--) {
        if (++trials > MAX_TRIALS || Date.now() > until) return changed ? ids : null
        const next = ids.filter((other) => other !== id)
        next.splice(to, 0, id)
        const trial = makePlan(inSequence(input, next))
        // Others use this server while it looks.
        await new Promise(setImmediate)
        if (!better(score(trial), score(best))) continue
        ids = next
        best = trial
        found = changed = true
        break
      }
      if (found) break
    }
  }
  return changed ? ids : null
}
