import { api } from '@/lib/api'

export type AdminMcpGrant = {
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

export async function getAdminMcpGrants(): Promise<AdminMcpGrant[]> {
  const res = await api.get<Envelope<AdminMcpGrant[]>>('/api/admin-mcp/grants')
  return res.data.data ?? []
}

export async function revokeAdminMcpGrant(id: number): Promise<Envelope<null>> {
  const res = await api.delete<Envelope<null>>(`/api/admin-mcp/grants/${id}`)
  return res.data
}

export async function getAdminMcpCalls(
  page: number,
  pageSize: number
): Promise<{ items: AdminMcpCall[]; total: number }> {
  const res = await api.get<Envelope<{ items: AdminMcpCall[]; total: number }>>(
    '/api/admin-mcp/calls',
    { params: { p: page, page_size: pageSize } }
  )
  return res.data.data ?? { items: [], total: 0 }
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
