import { config } from './config.ts'
import { demoTeam } from './demo.ts'

/**
 * Client for the gateway's internal API, the same contract boxai-chat uses.
 * Every call carries the shared secret; act-as calls name the user they run
 * for, and the gateway applies that user's ownership, quota, and billing.
 */

export type GatewayUser = {
  id: number
  username: string
  role: number
  group: string
  /** Administrators, the admin console's Ebox allowlist, and members of an active workspace. */
  agent_allowed?: boolean
  workspace?: GatewayWorkspace | null
}

export type GatewayWorkspace = {
  id: number
  name: string
  short_name: string
  /** 1 active, 2 disabled by BoxAI. */
  status: number
  role: 'admin' | 'member'
}

export class GatewayError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

export function gatewayFailureMessage(value: unknown): string {
  if (typeof value !== 'object' || value === null) return ''
  const failure = value as { message?: unknown; error?: { message?: unknown } }
  if (typeof failure.error?.message === 'string') return failure.error.message
  return typeof failure.message === 'string' ? failure.message : ''
}

/** The gateway account a person's work runs as: their own, or in the demo the one account that pays for every visitor. */
const actor = (userId: number) => config.demoUserId || userId

/** Headers that make the gateway run a request as `userId`. */
export function actAsHeaders(userId: number): Record<string, string> {
  return {
    'X-BoxAI-Internal-Secret': config.internalSecret,
    'X-BoxAI-Act-As-User': String(actor(userId)),
    // Members' Ebox usage is paid by their team when they have one.
    'X-BoxAI-Workspace-Funding': '1',
    // Files Ebox creates live in OVH Object Storage, not the main site's R2.
    'X-BoxAI-Storage-Backend': 'ovh',
  }
}

async function gatewayFetch<T>(
  path: string,
  init: RequestInit & { actAsUserId?: number } = {}
): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('X-BoxAI-Internal-Secret', config.internalSecret)
  if (init.actAsUserId) {
    headers.set('X-BoxAI-Act-As-User', String(actor(init.actAsUserId)))
    headers.set('X-BoxAI-Storage-Backend', 'ovh')
  }
  if (typeof init.body === 'string' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  const response = await fetch(`${config.gatewayBaseUrl}${path}`, {
    ...init,
    headers,
  })
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new GatewayError(
      `gateway ${path} responded ${response.status}`,
      response.status
    )
  }
  const envelope = body as { success?: boolean; message?: string; data?: T }
  if (!response.ok || !envelope || envelope.success !== true) {
    throw new GatewayError(
      gatewayFailureMessage(body) || `gateway ${path} failed`,
      response.status
    )
  }
  return envelope.data as T
}

/** Resolves a browser session cookie (forwarded verbatim) into the user. */
export function resolveSession(cookie: string): Promise<GatewayUser> {
  return gatewayFetch<GatewayUser>('/api/internal/session', {
    headers: { Cookie: cookie },
    signal: AbortSignal.timeout(5_000),
  })
}

export type ToolModels = {
  image_model: string
  video_model: string
  document: boolean
}

export function toolModels(
  userId: number,
  signal?: AbortSignal
): Promise<ToolModels> {
  return gatewayFetch<ToolModels>('/api/internal/playground/tool-models', {
    actAsUserId: userId,
    signal,
  })
}

export type ImportedAsset = {
  id: number
  kind: string
  name: string
  mime: string
  size: number
  url: string
}

export function importAsset(
  userId: number,
  body: { source_url: string; kind: 'image' | 'video' | 'audio' },
  signal?: AbortSignal
): Promise<ImportedAsset> {
  return gatewayFetch<ImportedAsset>('/api/internal/playground/assets/import', {
    method: 'POST',
    actAsUserId: userId,
    body: JSON.stringify(body),
    signal,
  })
}

export function uploadAsset(
  userId: number,
  file: Blob,
  filename: string,
  signal?: AbortSignal
): Promise<ImportedAsset> {
  const form = new FormData()
  form.set('file', file, filename)
  return gatewayFetch<ImportedAsset>('/api/internal/playground/assets/upload', {
    method: 'POST',
    actAsUserId: userId,
    body: form,
    signal,
  })
}

export type TaskStatus = {
  task_id: string
  status: string
  progress: string
  fail_reason?: string
  video_url?: string
}

export function taskStatus(
  userId: number,
  taskId: string,
  signal?: AbortSignal
): Promise<TaskStatus> {
  return gatewayFetch<TaskStatus>(
    `/api/internal/playground/tasks/${encodeURIComponent(taskId)}`,
    { actAsUserId: userId, signal }
  )
}

export type DocumentPrompt = {
  system_prompt: string
  formats: string[]
  previous_keys: string[]
  previous_names: string[]
  max_attempts: number
}

export function prepareDocumentBuild(
  userId: number,
  body: { request_text: string },
  signal?: AbortSignal
): Promise<DocumentPrompt> {
  return gatewayFetch<DocumentPrompt>(
    '/api/internal/playground/documents/prompt',
    {
      method: 'POST',
      actAsUserId: userId,
      body: JSON.stringify(body),
      signal,
    }
  )
}

export type DocumentBuild = {
  status: 'completed' | 'failed'
  attempt: number
  assets?: ImportedAsset[]
  unverified?: string[]
  error?: string
  can_retry?: boolean
  retry_prompt?: string
}

export function buildDocument(
  userId: number,
  body: {
    external_run_id: string
    formats: string[]
    previous_keys: string[]
    previous_names: string[]
    code: string
    chat_model: string
  },
  signal?: AbortSignal
): Promise<DocumentBuild> {
  return gatewayFetch<DocumentBuild>(
    '/api/internal/playground/documents/build',
    {
      method: 'POST',
      actAsUserId: userId,
      body: JSON.stringify(body),
      signal,
    }
  )
}

/** A billed call through the gateway's /pg relay as `userId`. */
export async function relayJson<T>(
  userId: number,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal }
): Promise<T> {
  const response = await fetch(`${config.gatewayBaseUrl}/pg${path}`, {
    method: init.method ?? 'POST',
    headers: { ...actAsHeaders(userId), 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new GatewayError(
      gatewayFailureMessage(body) || `gateway /pg${path} failed`,
      response.status
    )
  }
  return body as T
}

/** A billed multipart call through the relay, such as editing a picture. */
export async function relayForm<T>(userId: number, path: string, form: FormData, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${config.gatewayBaseUrl}/pg${path}`, { method: 'POST', headers: actAsHeaders(userId), body: form, signal })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new GatewayError(gatewayFailureMessage(body) || `gateway /pg${path} failed`, response.status)
  return body as T
}

/** Downloads a gateway-relative result (such as a finished video) as `userId`. */
export async function relayBlob(
  userId: number,
  path: string,
  signal?: AbortSignal
): Promise<Blob> {
  const response = await fetch(`${config.gatewayBaseUrl}${path}`, {
    headers: actAsHeaders(userId),
    signal,
  })
  if (!response.ok) {
    throw new GatewayError(`gateway ${path} responded ${response.status}`)
  }
  return response.blob()
}

export type DocumentParse = {
  status: 'processing' | 'needs_ocr' | 'done' | 'failed'
  text?: string
  error?: string
  ocr?: {
    model: string
    prompt: string
    page_count: number
    page_urls: string[]
    execution_token: string
  }
}

export function assetParse(userId: number, assetId: number, signal?: AbortSignal): Promise<DocumentParse> {
  return gatewayFetch<DocumentParse>(`/api/internal/playground/assets/${assetId}/parse`, {
    actAsUserId: userId,
    signal,
  })
}

export function ensureAssetParse(
  userId: number,
  assetId: number,
  group: string,
  signal?: AbortSignal
): Promise<DocumentParse> {
  return gatewayFetch<DocumentParse>(`/api/internal/playground/assets/${assetId}/ensure-parse`, {
    method: 'POST',
    actAsUserId: userId,
    body: JSON.stringify({ group }),
    signal,
  })
}

export function importAssetParse(
  userId: number,
  assetId: number,
  body: { execution_token: string; text?: string; error?: string },
  signal?: AbortSignal
): Promise<DocumentParse> {
  return gatewayFetch<DocumentParse>(`/api/internal/playground/assets/${assetId}/parse/import`, {
    method: 'POST',
    actAsUserId: userId,
    body: JSON.stringify(body),
    signal,
  })
}

export type TeamMember = { user_id: number; username: string; display_name: string }

/** The caller's team as the gateway knows it, read with their own session. */
export async function teamMembers(cookie: string, userId: number): Promise<TeamMember[]> {
  if (config.demoCode) {
    seenTeams.set(userId, demoTeam())
    return demoTeam()
  }
  const response = await fetch(`${config.gatewayBaseUrl}/api/workspace/members`, {
    headers: { Cookie: cookie, 'BoxAI-User': String(userId) },
  })
  const body = (await response.json().catch(() => null)) as { success?: boolean; data?: TeamMember[] } | null
  if (!response.ok || !body?.success) throw new GatewayError('could not read your team', response.status)
  seenTeams.set(userId, body.data ?? [])
  return body.data ?? []
}

/** The team each person last saw, so the agent working for them can name people (it has no session to ask with). */
const seenTeams = new Map<number, TeamMember[]>()
export const knownTeam = (userId: number): TeamMember[] => seenTeams.get(userId) ?? []

const teamsAsked = new Map<number, number>()
const TEAM_MS = 10 * 60_000
/** Keeps `knownTeam` filled for someone who only talks to Ebox and never opens a page that lists the team. */
function seeTeam(cookie: string, userId: number): void {
  if (Date.now() - (teamsAsked.get(userId) ?? 0) < TEAM_MS) return
  teamsAsked.set(userId, Date.now())
  teamMembers(cookie, userId).catch(() => teamsAsked.delete(userId))
}

/** Who each person was at their last request: the agent working for them sees what they may, and not on access read long ago. */
const seenUsers = new Map<number, { user: GatewayUser; at: number }>()
const ACCESS_MS = 30 * 60_000
export function seeUser(user: GatewayUser, cookie: string): void {
  seenUsers.set(user.id, { user, at: Date.now() })
  if (user.workspace?.status === 1) seeTeam(cookie, user.id)
}
export function knownUser(userId: number): GatewayUser | undefined {
  const seen = seenUsers.get(userId)
  return seen && Date.now() - seen.at < ACCESS_MS ? seen.user : undefined
}
