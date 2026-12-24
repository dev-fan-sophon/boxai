/** Headcount arithmetic for the planning desk: the model supplies the inputs, this does the sums. */

export type RoleInput = { role: string; headcount: number; yearly_leavers: number; follows_workload: number; productivity_gain?: number; monthly_cost: number }
export type Case = 'cautious' | 'base' | 'expand'

const share = (value: unknown, name: string, low: number, high: number) => {
  const number = Number(value)
  if (!Number.isFinite(number) || number < low || number > high) throw new Error(`${name} is between ${low} and ${high}`)
  return number
}

/**
 * People needed at the end = today's × (1 + growth × how far the role follows the workload) ÷ (1 + productivity),
 * rounded up. Hires cover that gap and everyone expected to leave; a surplus is met by leavers first.
 */
export function forecast(input: { months: number; growth: Record<Case, number>; roles: RoleInput[] }) {
  const months = share(input.months, 'months', 1, 36)
  if (!Array.isArray(input.roles) || input.roles.length === 0 || input.roles.length > 60) throw new Error('give 1 to 60 roles')
  const cases = (['cautious', 'base', 'expand'] as const).map((name) => {
    const growth = share(input.growth?.[name], `growth.${name}`, -0.9, 5)
    const roles = input.roles.map((role) => {
      const headcount = Math.round(share(role.headcount, 'headcount', 0, 1_000_000))
      const factor = (1 + growth * share(role.follows_workload, 'follows_workload', 0, 1)) / (1 + share(role.productivity_gain ?? 0, 'productivity_gain', -0.5, 5))
      // 1.1 × 30 is 33.000000000000004 in floating point, and must not become 34 people.
      const needed = Math.ceil(Math.round(headcount * factor * 1e6) / 1e6)
      const leavers = Math.round(headcount * (1 - (1 - share(role.yearly_leavers, 'yearly_leavers', 0, 1)) ** (months / 12)))
      const cost = share(role.monthly_cost, 'monthly_cost', 0, 10_000_000_000)
      const gap = needed - headcount
      return { role: String(role.role).slice(0, 120), today: headcount, needed, gap, leavers, hires: Math.max(0, gap + leavers), surplus: Math.max(0, -(gap + leavers)), monthly_cost_today: headcount * cost, monthly_cost_end: needed * cost }
    })
    const sum = (key: 'today' | 'needed' | 'gap' | 'leavers' | 'hires' | 'surplus' | 'monthly_cost_today' | 'monthly_cost_end') => roles.reduce((total, role) => total + role[key], 0)
    const [from, to] = [sum('monthly_cost_today'), sum('monthly_cost_end')]
    return {
      case: name,
      growth,
      roles,
      total: { today: sum('today'), needed: sum('needed'), gap: sum('gap'), leavers: sum('leavers'), hires: sum('hires'), surplus: sum('surplus') },
      // Headcount moves evenly over the plan.
      cost_by_month: Array.from({ length: months }, (_, index) => Math.round(from + ((to - from) * (index + 1)) / months)),
    }
  })
  return { months, currency: 'VND', cases, method: 'needed = today × (1 + growth × follows_workload) ÷ (1 + productivity_gain), rounded up; hires = gap + expected leavers' }
}
