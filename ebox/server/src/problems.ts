/**
 * Why a model call did not go through, in the terms the interface explains to
 * people. Every place Ebox calls a model reports one of these instead of the
 * gateway's raw error.
 */
export type Problem = 'team_balance' | 'member_limit' | 'team_off' | 'balance' | 'busy' | 'failed'

/** Problems someone fixes by topping up or raising a limit. Work that hit one waits and resumes by itself. */
export const FUNDING: readonly Problem[] = ['team_balance', 'member_limit', 'team_off', 'balance']

// The gateway's error codes, as they appear in a failed call's message such as `403: {"code":"insufficient_team_quota"}`.
const CODES: [RegExp, Problem][] = [
  [/insufficient_team_quota/, 'team_balance'],
  [/team_member_limit_exceeded/, 'member_limit'],
  [/team_funding_unavailable/, 'team_off'],
  [/insufficient_user_quota|insufficient_subscription_quota|subscription_overage/, 'balance'],
  [/^(429|5\d\d):|service_unavailable|timed? ?out|aborted|fetch failed|ECONN/i, 'busy'],
]

export function problemOf(error: unknown): Problem {
  const text = error instanceof Error ? error.message : String(error)
  return CODES.find(([pattern]) => pattern.test(text))?.[1] ?? 'failed'
}

export const isFunding = (problem: Problem | null | undefined): boolean => !!problem && FUNDING.includes(problem)
