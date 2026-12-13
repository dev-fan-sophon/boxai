import { useSyncExternalStore } from 'react'

import { api, workspaceApi } from './api'
import type { Problem } from './api'

/**
 * Whether Ebox can pay for its work. Reading a file, translating and running
 * a task all stop for the same reason when the team's balance or a person's
 * monthly limit runs out, so the reason is known in one place: the interface
 * explains it once, and work that waited resumes when it is gone. The gateway
 * is what knows; nothing here remembers a refused call.
 */

const FUNDING: readonly Problem[] = ['team_balance', 'member_limit', 'team_off', 'balance']
export const isFunding = (problem: Problem | null | undefined): boolean => !!problem && FUNDING.includes(problem)

type State = {
  /** Why Ebox cannot run for this person now. Null when it can. */
  problem: Problem | null
  /** Whether the person is their team's admin, who can act on it. */
  admin: boolean
  /** Counts the times the problem went away, so views reload what waited. */
  restored: number
  /** Documents Ebox started reading again the last time it did. */
  resumed: number
}

let state: State = { problem: null, admin: false, restored: 0, resumed: 0 }
const listeners = new Set<() => void>()
let checking: Promise<void> | null = null
let checked = false

function set(next: Partial<State>): void {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFunding(): State {
  return useSyncExternalStore(subscribe, () => state)
}

/** A call just refused for lack of balance: look at the balance now instead of waiting for the next check. */
export function reportProblem(problem: Problem | null | undefined): void {
  if (isFunding(problem) && !state.problem) void checkFunding()
}

/** Reads the team's balance and the person's limit, and resumes the person's waiting work once they allow it. */
export function checkFunding(): Promise<void> {
  checking ??= workspaceApi
    .self()
    .then(async (self) => {
      const team = self.workspace
      const limit = self.monthly_limit ?? 0
      const problem: Problem | null = !team
        ? null
        : team.status !== 1
          ? 'team_off'
          : team.quota <= 0
            ? 'team_balance'
            : limit > 0 && (self.month_used ?? 0) >= limit
              ? 'member_limit'
              : null
      const back = state.problem !== null && problem === null
      // Work may also have waited while the person was away, so the first look resumes it too.
      const resume = team !== null && problem === null && (back || !checked)
      checked = true
      set({ problem, admin: self.role === 'admin' })
      if (!resume) return
      const { files } = await api.resume()
      if (back || files > 0) set({ restored: state.restored + 1, resumed: files })
    })
    // Not knowing is not a problem to show.
    .catch(() => undefined)
    .finally(() => {
      checking = null
    })
  return checking
}
