/**
 * Computers paired through BoxAI Connect, for computer use: pairing codes,
 * the device list, Stop, and the recorded steps of a conversation.
 */

export type Device = {
  id: string
  name: string
  platform: string
  created_at: number
  last_seen: number | null
  online: boolean
}

export type Pairing = { code: string; expires_at: number }

export type ComputerStepStatus = 'queued' | 'sent' | 'done' | 'error' | 'denied' | 'stopped'
export type ComputerStep = {
  id: string
  thread_id: string
  device_id: string
  device_name: string
  action: string
  /** Typed secrets come back masked. */
  args: Record<string, unknown>
  status: ComputerStepStatus
  text: string | null
  url: string | null
  title: string | null
  error: string | null
  screenshot: boolean
  created_at: number
  finished_at: number | null
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/ebox-api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: typeof init?.body === 'string' ? { 'content-type': 'application/json' } : undefined,
  })
  const body = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null
  if (!response.ok || !body?.success) throw new Error(body?.message || `request failed (${response.status})`)
  return body.data as T
}

export const devicesApi = {
  list: () => call<Device[]>('/devices'),
  pair: () => call<Pairing>('/devices/pairings', { method: 'POST' }),
  rename: (id: string, name: string) => call<Device>(`/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  revoke: (id: string) => call<void>(`/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Stop computer use in one conversation, or everywhere without a thread. */
  stop: (threadId?: string) => call<{ stopped: number }>('/devices/stop', { method: 'POST', body: JSON.stringify(threadId ? { thread_id: threadId } : {}) }),
  steps: (threadId: string) => call<ComputerStep[]>(`/devices/actions?thread=${encodeURIComponent(threadId)}`),
}

export const stepScreenshotUrl = (stepId: string) => `/ebox-api/devices/actions/${encodeURIComponent(stepId)}/screenshot`

/** Opens BoxAI Connect on the Account tab with the code filled in, where it is installed. */
export const pairingLink = (code: string) => `magpie://pair?code=${encodeURIComponent(code)}`
