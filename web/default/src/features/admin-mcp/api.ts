import { api } from '@/lib/api'

export type GrantPolicy = {
  scope: 'all' | 'readonly' | 'ebox' | 'channels'
  expires_at: number
  max_quota: number
  per_minute: number
}

export type AdminMcpApproval = {
  id: string
  client_name: string
  operation: string
  preview: string
  status: 'pending' | 'approved' | 'rejected' | 'used' | 'expired'
  created_at: number
  expires_at: number
}

export type AdminMcpGrant = GrantPolicy & {
  id: number
  user_id: number
  client_name: string
  created_at: number
  last_used_at: number
}

export type AdminMcpCall = {
  id: number
  user_id: number
  username: string
  client_name: string
  tool: string
  operation: string
  method: string
  path: string
  args: string
  status: number
  success: boolean
  message: string
  duration_ms: number
  created_at: number
}

export type AdminMcpSecretRequest = {
  id: string
  label: string
  client_name: string
  status: 'pending' | 'ready'
  expires_at: number
}

type Envelope<T> = { success: boolean; message?: string; data?: T }

export type CallFilters = Pick<
  AdminMcpCall,
  'operation' | 'client_name' | 'username'
>
export type Page<T> = { items: T[]; total: number }
export const PAGE_SIZE = 20

type Resources = {
  calls: AdminMcpCall
  approvals: AdminMcpApproval
  grants: AdminMcpGrant
}

export async function getAdminMcpPage<K extends keyof Resources>(
  resource: K,
  page: number,
  filters?: CallFilters | { id: string }
): Promise<Page<Resources[K]>> {
  const { data } = await api.get<Envelope<Page<Resources[K]>>>(
    `/api/admin-mcp/${resource}`,
    {
      params: { p: page, page_size: PAGE_SIZE, ...filters },
    }
  )
  if (!data.success || !data.data) throw data
  return data.data
}

export async function decideApproval(
  id: string,
  approve: boolean
): Promise<void> {
  const { data } = await api.post<Envelope<null>>(
    `/api/admin-mcp/approvals/${encodeURIComponent(id)}/decision`,
    { approve }
  )
  if (!data.success) throw data
}

export async function updateGrant(
  id: number,
  policy: GrantPolicy
): Promise<void> {
  const { data } = await api.put<Envelope<null>>(
    `/api/admin-mcp/grants/${id}`,
    policy
  )
  if (!data.success) throw data
}

export async function revokeAdminMcpGrant(id: number): Promise<void> {
  const { data } = await api.delete<Envelope<null>>(
    `/api/admin-mcp/grants/${id}`
  )
  if (!data.success) throw data
}

export async function getAdminMcpSecretRequest(
  id: string
): Promise<Envelope<AdminMcpSecretRequest>> {
  const res = await api.get<Envelope<AdminMcpSecretRequest>>(
    `/api/admin-mcp/secrets/${encodeURIComponent(id)}`,
    { skipBusinessError: true }
  )
  return res.data
}

export async function submitAdminMcpSecret(
  id: string,
  value: string
): Promise<Envelope<null>> {
  const res = await api.post<Envelope<null>>(
    `/api/admin-mcp/secrets/${encodeURIComponent(id)}`,
    { value },
    { skipBusinessError: true }
  )
  return res.data
}
