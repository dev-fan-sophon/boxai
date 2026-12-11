/** Client for the agent server under /agent-api, with the site's session cookie. */

export type ThreadStatus = 'idle' | 'running' | 'error'

export type Thread = {
  id: string
  title: string
  model: string
  status: ThreadStatus
  created_at: number
  updated_at: number
}

export type TextPart = { type: 'text'; text: string }
export type ThinkingPart = { type: 'thinking'; thinking: string }
export type ToolCallPart = {
  type: 'toolCall'
  id: string
  name: string
  arguments: Record<string, unknown>
}
export type AssistantMessage = {
  role: 'assistant'
  content: Array<TextPart | ThinkingPart | ToolCallPart>
  model?: string
  stopReason?: 'stop' | 'toolUse' | 'length' | 'error' | 'aborted' | 'pending'
  errorMessage?: string
}
export type UserMessage = {
  role: 'user'
  content: string | Array<TextPart | { type: 'image' }>
}
export type ToolResultMessage = {
  role: 'toolResult'
  toolCallId: string
  toolName: string
  content: Array<TextPart | { type: string }>
  details?: unknown
  isError: boolean
}

export type Entry = {
  id: number
  kind: string
  model?: Array<AssistantMessage | UserMessage | ToolResultMessage>
  /** `boxai.user`: UserEntryData; `boxai.answer`: AnswerEntryData. */
  data?: unknown
}

export type AttachmentStatus = 'processing' | 'ready' | 'failed'
export type Attachment = {
  id: string
  name: string
  mime: string
  size: number
  status: AttachmentStatus
  error: string | null
}
export type UserEntryData = { text: string; attachments: Attachment[] }
export type AnswerEntryData = { name: string; version: number; title: string; summary: string }

export type ArtifactKind = 'report' | 'decision' | 'plan'
export type ArtifactState = 'open' | 'answered' | 'closed'
export type ArtifactComment = { anchor: string; quote: string; text: string }
export type ArtifactResponse = {
  version: number
  values: Record<string, string | string[] | number>
  comments: ArtifactComment[]
  action?: string
  summary: string
}
export type ArtifactRecord = {
  name: string
  version: number
  kind: ArtifactKind
  title: string
  wait: boolean
  state: ArtifactState
  response: ArtifactResponse | null
  updated_at: number
}
export type ArtifactDocument = ArtifactRecord & {
  html: string
  versions: { version: number; state: ArtifactState; updated_at: number }[]
}
/** What a publish_artifact or ask_user result's details hold. */
export type ArtifactDetails = Pick<ArtifactRecord, 'name' | 'version' | 'title' | 'kind' | 'wait'>
export type ArtifactAnswer = {
  version: number
  values: Record<string, string | string[] | number>
  comments: ArtifactComment[]
  action?: string
}

export type PushSubscriptionJson = { endpoint: string; keys: { p256dh: string; auth: string } }

export type LiveTool = { callId: string; name: string; status: string; details?: unknown }

export type Live = {
  run?: { taskId: number }
  generation?: { attempt: number; message?: AssistantMessage }
  tools?: LiveTool[]
}

export type View = { before: number | null; entries: Entry[]; live: Live }

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/agent-api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: typeof init?.body === 'string' ? { 'content-type': 'application/json' } : undefined,
  })
  const body = (await response.json().catch(() => null)) as {
    success?: boolean
    message?: string
    data?: T
  } | null
  if (!response.ok || !body?.success) {
    throw new ApiError(body?.message || `request failed (${response.status})`, response.status)
  }
  return body.data as T
}

const requestId = () => crypto.randomUUID()

export const api = {
  me: () => request<{ id: number; username: string }>('/me'),
  models: () => request<string[]>('/models'),
  threads: () => request<Thread[]>('/threads'),
  createThread: (content: string, attachments: string[], model: string) =>
    request<Thread>('/threads', {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, requestId: requestId() }),
    }),
  send: (id: string, content: string, attachments: string[], model: string) =>
    request<void>(`/threads/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, requestId: requestId() }),
    }),
  upload: (file: File) => {
    const form = new FormData()
    form.set('file', file)
    return request<Attachment>('/uploads', { method: 'POST', body: form })
  },
  attachment: (id: string) => request<Attachment>(`/uploads/${id}`),
  artifacts: (id: string) => request<ArtifactRecord[]>(`/threads/${id}/artifacts`),
  artifact: (id: string, name: string, version: number) =>
    request<ArtifactDocument>(`/threads/${id}/artifacts/${name}?version=${version}`),
  answer: (id: string, name: string, answer: ArtifactAnswer) =>
    request<ArtifactRecord>(`/threads/${id}/artifacts/${name}/responses`, {
      method: 'POST',
      body: JSON.stringify({ ...answer, requestId: requestId() }),
    }),
  pushKey: () => request<{ publicKey: string }>('/push/key'),
  subscribe: (subscription: PushSubscriptionJson) =>
    request<void>('/push/subscriptions', { method: 'POST', body: JSON.stringify(subscription) }),
  unsubscribe: (endpoint: string) =>
    request<void>('/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  stop: (id: string) => request<void>(`/threads/${id}/stop`, { method: 'POST' }),
  rename: (id: string, title: string) =>
    request<Thread>(`/threads/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
  remove: (id: string) => request<void>(`/threads/${id}`, { method: 'DELETE' }),
  earlier: (id: string, before: number) =>
    request<Entry[]>(`/threads/${id}/entries?before=${before}`),
}

export const attachmentUrl = (id: string) => `/agent-api/uploads/${id}/content`

/** Follows a thread's view; EventSource reconnects by itself after drops. */
export function watchThread(id: string, onView: (view: View) => void): () => void {
  const source = new EventSource(`/agent-api/threads/${id}/events`)
  source.addEventListener('view', (event) => {
    onView(JSON.parse((event as MessageEvent<string>).data) as View)
  })
  return () => source.close()
}
