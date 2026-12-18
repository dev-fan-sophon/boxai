import { api } from '@/lib/api'

export type Team = {
  id: number
  name: string
  short_name: string
  created_by: number
  created_at: number
  status: number
  quota: number
  used_quota: number
}
export type Member = {
  user_id: number
  username: string
  display_name: string
  email: string
  role: 'admin' | 'member' | 'service'
  monthly_limit: number
  month_used: number
}
type Page<T> = { items: T[] | null; total: number }
export type Directory = Page<Team & { creator: string; members: number }>
export type Detail = {
  detail: {
    workspace: Team
    members: Member[] | null
    usage: { model: string; requests: number; quota: number }[] | null
  }
  audit: Page<{
    id: number
    created_at: number
    actor_username: string
    actor_user_id: number
    action: string
    target_username: string
    detail: string
  }>
}
export type Change =
  | { kind: 'quota' | 'status' }
  | { kind: 'limit' | 'role'; member: Member }
const base = '/api/workspace-admin/workspaces'
export const keys = ['admin', 'ebox-workspaces']

export async function load<T>(
  path: string,
  page: number,
  keyword?: string
): Promise<T> {
  const { data } = await api.get(base + path, {
    params: { keyword, p: page, page_size: 10 },
  })
  if (!data.success) throw new Error(data.message)
  return data.data
}

export async function update(
  team: Team,
  change: Change,
  quota: number,
  note: string
) {
  const path = `${base}/${team.id}`
  let response
  if (change.kind === 'quota') {
    response = await api.post(`${path}/quota`, { quota, note })
  } else if (change.kind === 'status') {
    response = await api.put(`${path}/status`, {
      status: team.status === 1 ? 2 : 1,
    })
  } else if ('member' in change) {
    const body =
      change.kind === 'limit'
        ? { monthly_limit: quota }
        : { role: change.member.role === 'admin' ? 'member' : 'admin' }
    response = await api.put(`${path}/members/${change.member.user_id}`, body)
  }
  if (!response?.data.success) throw new Error(response?.data.message)
}
