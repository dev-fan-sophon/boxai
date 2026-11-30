import type { ApiResponse } from '@/features/users/types'
import { api } from '@/lib/api'

export interface UnsubscribeStatus {
  email: string
  unsubscribed: boolean
  reason?: string
}

export async function getUnsubscribeStatus(
  token: string
): Promise<ApiResponse<UnsubscribeStatus>> {
  const res = await api.get('/api/email/unsubscribe', {
    params: { token },
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export async function setUnsubscribed(
  token: string,
  unsubscribed: boolean
): Promise<ApiResponse<UnsubscribeStatus>> {
  const path = unsubscribed
    ? '/api/email/unsubscribe'
    : '/api/email/resubscribe'
  const res = await api.post(path, { token })
  return res.data
}
