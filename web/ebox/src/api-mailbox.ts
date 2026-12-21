/**
 * A recruiting desk's mailbox under /ebox-api/spaces/:id/mailbox: the company
 * mailbox applications arrive in, read over IMAP every five minutes.
 */

export type MailboxSecurity = 'tls' | 'starttls'
/** Why the last read failed; the card says it in the reader's words. */
export type MailboxError = 'auth' | 'host' | 'connect' | 'tls' | 'folder' | 'storage' | 'key' | 'balance' | 'failed'
export type MailboxCounts = { received: number; filed: number; needs_confirm: number; ignored: number }
export type MailboxWaiting = { thread_id: string; number: number; title: string; sender: string; position: string; created_at: number }

export type MailboxStatus = {
  eligible: boolean
  /** Whether the server can keep a password safely; without it nothing can be connected. */
  key_ready: boolean
  syncing: boolean
  can_manage: boolean
  mailbox: {
    /** Empty for people who are not the desk's managers. */
    host: string
    port: number
    security: MailboxSecurity | 'none'
    username: string
    folder: string
    filter: string
    state: 'active' | 'paused'
    connected_name: string
    connected_at: number
    last_sync: number | null
    last_error: MailboxError | null
    counts: MailboxCounts
    waiting: MailboxWaiting[]
  } | null
}

export type MailboxInput = { host: string; port: number; security: MailboxSecurity; username: string; password?: string; folder: string; filter: string }
export type MailboxLogEntry = {
  at: number
  sender: string
  subject: string
  outcome: 'filed' | 'confirm' | 'ignored' | 'failed'
  reason: string
  position: string
  thread_id: string | null
}

export class MailboxApiError extends Error {
  readonly status: number
  readonly code: MailboxError | undefined
  constructor(message: string, status: number, code?: MailboxError) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/ebox-api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: typeof init?.body === 'string' ? { 'content-type': 'application/json' } : undefined,
  })
  const body = (await response.json().catch(() => null)) as { success?: boolean; message?: string; code?: MailboxError; data?: T } | null
  if (!response.ok || !body?.success) throw new MailboxApiError(body?.message || `request failed (${response.status})`, response.status, body?.code)
  return body.data as T
}

const base = (spaceId: string) => `/spaces/${encodeURIComponent(spaceId)}/mailbox`

export const mailboxApi = {
  get: (spaceId: string) => request<MailboxStatus>(base(spaceId)),
  /** Tests the connection on the server, then saves it. Leave the password out to keep the saved one. */
  save: (spaceId: string, input: MailboxInput) => request<MailboxStatus>(base(spaceId), { method: 'PUT', body: JSON.stringify(input) }),
  pause: (spaceId: string, paused: boolean) => request<MailboxStatus>(base(spaceId), { method: 'PUT', body: JSON.stringify({ paused }) }),
  disconnect: (spaceId: string) => request<void>(base(spaceId), { method: 'DELETE' }),
  test: (spaceId: string, input: MailboxInput) => request<{ messages: number; folders: string[] }>(`${base(spaceId)}/test`, { method: 'POST', body: JSON.stringify(input) }),
  sync: (spaceId: string) => request<MailboxStatus>(`${base(spaceId)}/sync`, { method: 'POST' }),
  log: (spaceId: string) => request<MailboxLogEntry[]>(`${base(spaceId)}/log`),
}
