/**
 * Clients for the Ebox server under /ebox-api and the gateway's workspace API
 * under /api/workspace, both with the site's session cookie.
 */

export type ThreadStatus = 'idle' | 'running' | 'error'

export type Thread = {
  id: string
  title: string
  model: string
  status: ThreadStatus
  space_id?: string | null
  created_at: number
  updated_at: number
}
/** One thread as GET /threads/:id gives it: its Space, and whether the viewer may delete it. */
export type ThreadInfo = Thread & { space: { id: string; name: string } | null; can_delete: boolean; read_only?: boolean }

export type SpaceVisibility = 'workspace' | 'members'
export type Space = {
  id: string
  workspace_id: number
  name: string
  goal: string
  visibility: SpaceVisibility
  created_by: number
  created_at: number
  updated_at: number
  can_manage?: boolean
  members?: number[]
}
export type TaskCard = {
  number: number | null
  stage: string | null
  /** The stage's label in the Space's Box, such as Approved. */
  stage_label: string | null
  assignee_name: string | null
  due_date: string | null
  id: string
  title: string
  status: ThreadStatus
  model: string
  started_by: string
  people: string[]
  waiting: string[]
  created_at: number
  updated_at: number
}
export type SpaceRole = 'manager' | 'member' | 'viewer'
export type SpaceDetail = Space & { can_manage: boolean; role: SpaceRole | null; members: number[]; threads: TaskCard[] }

export type BoxPrincipal = string
export type BoxAction = { id: string; label: string; from: string[]; to: string; by: BoxPrincipal[]; note?: boolean }
export type BoxView = {
  id: string
  title: string
  type: 'overview' | 'list' | 'board' | 'due' | 'calendar' | 'stats' | 'files'
  stages?: string[]
  mine?: 'assigned' | 'requested'
  days?: number
  field?: string
  by?: 'stage' | 'month' | 'assignee'
}
export type BoxDefinition = {
  title: string
  privacy: 'space' | 'own'
  stages: { id: string; label: string; final?: boolean }[]
  fields: { id: string; label: string; type: 'text' | 'number' | 'date' }[]
  roles: { id: string; label: string }[]
  actions: BoxAction[]
  views: BoxView[]
  remind_days: number[]
}
export type BoxSuggestion = {
  action?: string
  due_date?: string
  assignee?: { id: number; name: string }
  fields?: Record<string, string | number>
  reason: string
  at: number
}
export type BoxTask = {
  thread_id: string
  space_id: string
  number: number
  title: string
  stage: string
  requester_id: number
  requester_name: string
  assignee_id: number | null
  assignee_name: string | null
  due_at: number | null
  due_date: string | null
  overdue: boolean
  fields: Record<string, string | number>
  suggestion: BoxSuggestion | null
  version: number
  created_at: number
  updated_at: number
  actions: { id: string; label: string; note: boolean }[]
  can_edit: boolean
  /** Amounts and other details change only while the task is in its first stage. */
  fields_open: boolean
  /** Whether the reader may accept Ebox's suggestion with their own rights. */
  can_accept?: boolean
  /** Accepting applies the field changes only; the action waits for someone who may take it. */
  accepts_changes_only?: boolean
}
export type BoxEvent = { id: number; actor_name: string; via: 'user' | 'agent' | 'system'; action: string; detail: string; created_at: number }
export type BoxVersionInfo = { version: number; state: 'draft' | 'published' | 'discarded'; author_name: string; via: 'user' | 'agent'; note: string; created_at: number; decided_by: string | null }
export type KnowledgeDraft = { id: string; thread_id: string; name: string; content: string; reason: string; author_name: string; created_at: number }
export type BoxState = {
  version: number
  definition: BoxDefinition
  role: SpaceRole | null
  my_roles: string[]
  tasks: BoxTask[]
  draft: (BoxVersionInfo & { definition: BoxDefinition }) | null
  history: BoxVersionInfo[]
  knowledge: KnowledgeDraft[]
  supersessions: SupersedeProposal[]
  /** The Space folder's newest uploads, any version. */
  files: SpaceFile[]
}
export type SupersedeProposal = { id: string; old_path: string; new_path: string; reason: string; author_name: string; created_at: number }
export type SpacePerson = { user_id: number; name: string; username: string; role: SpaceRole; creator: boolean; box_roles: string[]; team_roles: string[] }
export type TeamRole = { id: string; label: string }
/** A team word with its form in each language; translation, the agent, and summaries all use it. */
export type GlossaryTerm = { id?: string; forms: Partial<Record<Language, string>>; note: string }
export type TeamRoles = { roles: TeamRole[]; holders: { role: string; user_id: number }[]; presets: TeamRole[] }
/** A message between people in a Space task, placed after conversation entry `after_entry`. */
export type ChatMessage = {
  id: number
  user_id: number
  author: string
  badge: string
  text: string
  attachments: { id: string; name: string; mime: string; size: number }[]
  mentions: number[]
  after_entry: number
  created_at: number
}
export type InboxTask = BoxTask & { space_name: string }
export type FileKind = 'contract' | 'quote' | 'invoice' | 'policy' | 'form' | 'report' | 'other'
export type SpaceFile = {
  id: string
  path: string
  name: string
  mime: string
  size: number
  status: AttachmentStatus
  error: string | null
  uploaded_by: number
  uploader_name: string
  created_at: number
  version: number
  /** Whether this is the newest version of its path. */
  current: boolean
  state: 'active' | 'superseded'
  superseded_by: string | null
  effective_from: string | null
  summary: string | null
  facts: {
    key_facts: string[]
    due_dates: { date: string; what: string }[]
    kind?: FileKind
    headline?: string
    amount?: string
    parties?: string[]
    /** Problems Ebox saw in the document, such as two clauses that disagree. */
    issues?: string[]
  } | null
  /** What changed from the previous version. */
  changes: string | null
}
export type SpaceSearchHit = { path: string; file_id: string; line: number; text: string; version: number; old: boolean }
export type SpaceInput = { name: string; goal: string; visibility: SpaceVisibility; members: number[]; template?: string; lang?: 'vi' | 'en' }
export type SpaceTemplate = { id: string; name: string; summary: string; goal: string; flow: string }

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
/** `author` is set on messages in a Space thread, where several people write. */
export type UserEntryData = { text: string; attachments: Attachment[]; author?: string; author_id?: number; badge?: string }
export type AnswerEntryData = { name: string; version: number; title: string; summary: string; author_id?: number; author?: string }

export type ArtifactKind = 'report' | 'decision' | 'plan'
export type ArtifactState = 'open' | 'answered' | 'closed'
export type ArtifactComment = { anchor: string; quote: string; text: string }
export type ArtifactResponse = {
  version: number
  values: Record<string, string | string[] | number>
  comments: ArtifactComment[]
  action?: string
  summary: string
  by?: { id: number; name: string }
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
  /** Why the last run ended early, such as when someone stopped it. */
  runFailure?: { reason: string }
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
  const response = await fetch(`/ebox-api${path}`, {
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

export type WorkspaceRole = 'admin' | 'member'
export type SessionWorkspace = { id: number; name: string; short_name: string; status: number; role: WorkspaceRole }
export type Language = 'en' | 'vi' | 'zh' | 'fr' | 'ru' | 'ja'
export const LANGUAGES: Language[] = ['en', 'vi', 'zh', 'fr', 'ru', 'ja']
/** `lang` is null until the reader picks one; others' writing is translated into it while `translate` is on. */
export type Prefs = { lang: Language | null; translate: boolean } & Settings
export type Theme = 'system' | 'light' | 'dark'
export type PushKind = 'done' | 'mention' | 'box' | 'due'
/** What else each person chose: how Ebox looks, the model new tasks start on, and which pushes reach them when. */
export type Settings = {
  theme: Theme
  reduce_motion: boolean
  compact: boolean
  timezone: string | null
  model: string | null
  notify: Record<PushKind, boolean>
  quiet: { on: boolean; from: number; to: number }
}
export type Me = {
  prefs: Prefs
  id: number
  username: string
  allowed: boolean
  can_create_workspace: boolean
  workspace: SessionWorkspace | null
}

export const api = {
  me: () => request<Me>('/me'),
  models: () => request<string[]>('/models'),
  /** Saves the fields given; the others keep their value. */
  setPrefs: (prefs: Partial<Omit<Prefs, 'notify' | 'quiet'>> & { notify?: Partial<Settings['notify']>; quiet?: Partial<Settings['quiet']> }) =>
    request<Prefs>('/me/prefs', { method: 'PUT', body: JSON.stringify(prefs) }),
  /** One push to the caller's own devices; how many got it. */
  testPush: (body: string) => request<{ devices: number }>(`/push/test?body=${encodeURIComponent(body)}`, { method: 'POST' }),
  /** Each text in `lang`; null where it already is, or where it failed (listed in `failed`). */
  translate: (texts: string[], lang: Language) =>
    request<{ texts: (string | null)[]; failed: number[] }>('/translate', { method: 'POST', body: JSON.stringify({ texts, lang }) }),
  threads: () => request<Thread[]>('/threads'),
  thread: (id: string) => request<ThreadInfo>(`/threads/${id}`),
  createThread: (content: string, attachments: string[], model: string) =>
    request<Thread>('/threads', {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, requestId: requestId() }),
    }),
  /** In a Space, a message without @Ebox is chat between people and comes back as `chat`. */
  send: (id: string, content: string, attachments: string[], model: string, mentions: number[] = []) =>
    request<{ chat?: ChatMessage } | undefined>(`/threads/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, mentions, requestId: requestId() }),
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

/** `thread` lets others in a Space task open what someone sent there. */
/** A file Ebox generated in a task, readable by everyone in the task. */
export const assetUrl = (thread: string, assetId: number) => `/ebox-api/threads/${thread}/assets/${assetId}/content`
export const attachmentUrl = (id: string, thread?: string) => `/ebox-api/uploads/${id}/content${thread ? `?thread=${thread}` : ''}`

export const spaceApi = {
  list: () => request<Space[]>('/spaces'),
  templates: (lang: 'vi' | 'en') => request<SpaceTemplate[]>(`/space-templates?lang=${lang}`),
  get: (id: string) => request<SpaceDetail>(`/spaces/${id}`),
  create: (input: SpaceInput) => request<Space>('/spaces', { method: 'POST', body: JSON.stringify(input) }),
  update: (id: string, input: SpaceInput) => request<Space>(`/spaces/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  archive: (id: string) => request<void>(`/spaces/${id}`, { method: 'DELETE' }),
  archived: () => request<Space[]>('/spaces-archived'),
  restore: (id: string) => request<void>(`/spaces/${id}/restore`, { method: 'POST' }),
  startTask: (id: string, content: string, attachments: string[], model: string, mentions: number[] = []) =>
    request<ThreadInfo>(`/spaces/${id}/threads`, {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, mentions, requestId: requestId() }),
    }),
  artifacts: (id: string) => request<(ArtifactRecord & { thread_id: string; thread_title: string })[]>(`/spaces/${id}/artifacts`),
  files: (id: string) => request<SpaceFile[]>(`/spaces/${id}/files`),
  upload: (id: string, file: File, folder: string) => {
    const form = new FormData()
    form.set('file', file)
    form.set('folder', folder)
    return request<SpaceFile & { candidates: SpaceFile[] }>(`/spaces/${id}/files`, { method: 'POST', body: form })
  },
  removeFile: (id: string, fileId: string) => request<void>(`/spaces/${id}/files/${fileId}`, { method: 'DELETE' }),
  versions: (id: string, fileId: string) => request<SpaceFile[]>(`/spaces/${id}/files/${fileId}/versions`),
  /** Marks a document replaced by the one at `superseded_by` (null: active again), or sets its effective date. */
  updateFile: (id: string, fileId: string, change: { superseded_by?: string | null; effective_from?: string | null }) =>
    request<SpaceFile>(`/spaces/${id}/files/${fileId}`, { method: 'PATCH', body: JSON.stringify(change) }),
  fileTask: (id: string, fileId: string, title: string, due: string, model: string) =>
    request<BoxTask>(`/spaces/${id}/files/${fileId}/tasks`, { method: 'POST', body: JSON.stringify({ title, due, model }) }),
  decideSupersede: (id: string, proposalId: string, accept: boolean) =>
    request<void>(`/spaces/${id}/supersessions/${proposalId}`, { method: 'POST', body: JSON.stringify({ accept }) }),
  search: (id: string, query: string) => request<SpaceSearchHit[]>(`/spaces/${id}/search?q=${encodeURIComponent(query)}`),
  people: (id: string) => request<SpacePerson[]>(`/spaces/${id}/people`),
  setPerson: (id: string, userId: number, change: { role?: SpaceRole | null; box_roles?: string[] }) =>
    request<void>(`/spaces/${id}/people/${userId}`, { method: 'PUT', body: JSON.stringify(change) }),
}

/** The team's roles: admins define them once and give them to members; every Space's Box can use them. */
export const glossaryApi = {
  get: () => request<GlossaryTerm[]>('/team/glossary'),
  set: (terms: GlossaryTerm[]) => request<GlossaryTerm[]>('/team/glossary', { method: 'PUT', body: JSON.stringify({ terms }) }),
}

export const teamRolesApi = {
  get: (lang: 'vi' | 'en') => request<TeamRoles>(`/team/roles?lang=${lang}`),
  set: (roles: TeamRole[]) => request<TeamRole[]>('/team/roles', { method: 'PUT', body: JSON.stringify({ roles }) }),
  setMember: (userId: number, roles: string[]) =>
    request<string[]>(`/team/roles/members/${userId}`, { method: 'PUT', body: JSON.stringify({ roles }) }),
}

export const boxApi = {
  get: (spaceId: string) => request<BoxState>(`/spaces/${spaceId}/box`),
  task: (spaceId: string, threadId: string) => request<BoxTask & { events: BoxEvent[] }>(`/spaces/${spaceId}/tasks/${threadId}`),
  act: (spaceId: string, threadId: string, action: string, version: number, note: string) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/actions`, { method: 'POST', body: JSON.stringify({ action, version, note }) }),
  edit: (spaceId: string, threadId: string, change: { assignee_id?: number | null; due_date?: string | null; fields?: Record<string, unknown> }, version: number) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}`, { method: 'PATCH', body: JSON.stringify({ ...change, version }) }),
  suggestion: (spaceId: string, threadId: string, accept: boolean, version: number) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/suggestion`, { method: 'POST', body: JSON.stringify({ accept, version }) }),
  draft: (spaceId: string, threadId: string, keep: boolean) =>
    request<BoxTask | null>(`/spaces/${spaceId}/tasks/${threadId}/draft`, { method: 'POST', body: JSON.stringify({ keep }) }),
  decide: (spaceId: string, version: number, publish: boolean) =>
    request<void>(`/spaces/${spaceId}/box/versions/${version}`, { method: 'POST', body: JSON.stringify({ publish }) }),
  knowledge: (spaceId: string, noteId: string, approve: boolean) =>
    request<void>(`/spaces/${spaceId}/knowledge/${noteId}`, { method: 'POST', body: JSON.stringify({ approve }) }),
  inbox: () => request<InboxTask[]>('/inbox'),
}

export const spaceFileUrl = (spaceId: string, fileId: string) => `/ebox-api/spaces/${spaceId}/files/${fileId}/content`

/** Follows a thread's view; EventSource reconnects by itself after drops. */
export function watchThread(id: string, onView: (view: View) => void, onChat: (messages: ChatMessage[]) => void): () => void {
  const source = new EventSource(`/ebox-api/threads/${id}/events`)
  source.addEventListener('view', (event) => {
    onView(JSON.parse((event as MessageEvent<string>).data) as View)
  })
  source.addEventListener('chat', (event) => {
    onChat(JSON.parse((event as MessageEvent<string>).data) as ChatMessage[])
  })
  return () => source.close()
}

export type Workspace = {
  id: number
  name: string
  short_name: string
  status: number
  quota: number
  used_quota: number
  created_at: number
}
export type WorkspaceSelf = {
  workspace: Workspace | null
  role: WorkspaceRole | ''
  quota_per_unit?: number
  monthly_limit?: number
  month_used?: number
}
export type WorkspaceMember = {
  user_id: number
  username: string
  display_name: string
  email: string
  role: WorkspaceRole
  created_at: number
  monthly_limit: number
  month_used: number
}
export type WorkspaceServiceAccount = {
  user_id: number
  name: string
  monthly_limit: number
  month_used: number
  key_preview: string
  created_at: number
}
export type WorkspaceUsageRow = {
  day: string
  user_id: number
  username: string | null
  model_name: string
  quota: number
  requests: number
}
export type WorkspaceInvite = {
  id: number
  role: WorkspaceRole
  max_uses: number
  uses: number
  expires_at: number
  created_at: number
}
export type WorkspaceAuditEvent = {
  id: number
  actor_user_id: number
  actor_username: string
  target_username: string | null
  action: string
  target_type: string
  target_id: number
  detail: string
  created_at: number
}
export type InvitePreview = { name: string; short_name: string; role: WorkspaceRole; expires_at: number; invited_by?: string }

let gatewayUserId = 0
/** The gateway's user API wants the signed-in user's ID in a header, as the main site sends it. */
export function setGatewayUser(id: number): void {
  gatewayUserId = id
}

/** The team API on the gateway. */
const gateway = <T>(path: string, method = 'GET', body?: unknown) => callGateway<T>(`/api/workspace${path}`, method, body)

async function callGateway<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: {
      'BoxAI-User': String(gatewayUserId),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null
  if (!response.ok || !result?.success) {
    throw new ApiError(result?.message || `request failed (${response.status})`, response.status)
  }
  return result.data as T
}

export const workspaceApi = {
  self: () => gateway<WorkspaceSelf>(''),
  create: (name: string, shortName: string) => gateway<{ workspace: Workspace }>('', 'POST', { name, short_name: shortName }),
  rename: (name: string) => gateway<{ workspace: Workspace }>('', 'PUT', { name }),
  remove: () => gateway<void>('', 'DELETE'),
  members: () => gateway<WorkspaceMember[]>('/members'),
  setRole: (userId: number, role: WorkspaceRole) => gateway<void>(`/members/${userId}`, 'PUT', { role }),
  removeMember: (userId: number) => gateway<void>(`/members/${userId}`, 'DELETE'),
  invites: () => gateway<WorkspaceInvite[]>('/invites'),
  createInvite: (role: WorkspaceRole, days: number, maxUses: number) =>
    gateway<{ invite: WorkspaceInvite; code: string }>('/invites', 'POST', { role, days, max_uses: maxUses }),
  revokeInvite: (id: number) => gateway<void>(`/invites/${id}`, 'DELETE'),
  previewInvite: (code: string) => gateway<InvitePreview>('/invites/preview', 'POST', { code }),
  join: (code: string) => gateway<{ workspace: Workspace }>('/join', 'POST', { code }),
  setLimit: (userId: number, monthlyLimit: number) =>
    gateway<void>(`/members/${userId}/limit`, 'PUT', { monthly_limit: monthlyLimit }),
  usage: (days: number) => gateway<{ since: string; rows: WorkspaceUsageRow[] | null }>(`/usage?days=${days}`),
  serviceAccounts: () => gateway<WorkspaceServiceAccount[]>('/service-accounts'),
  createServiceAccount: (name: string) =>
    gateway<{ account: WorkspaceServiceAccount; key: string }>('/service-accounts', 'POST', { name }),
  removeServiceAccount: (userId: number) => gateway<void>(`/service-accounts/${userId}`, 'DELETE'),
  audit: (page: number) =>
    gateway<{ items: WorkspaceAuditEvent[] | null; total: number }>(`/audit?p=${page}&page_size=50`),
}

export const inviteLink = (code: string) => `${window.location.origin}/ebox/join/${code}`

export type Account = { id: number; username: string; display_name: string; email: string }
export type PasskeyStatus = { enabled: boolean; last_used_at?: string | null }

/** The signed-in person's account on BoxAI itself: Ebox shows it, and the gateway keeps it. */
export const accountApi = {
  self: () => callGateway<Account>('/api/user/self'),
  rename: (displayName: string) => callGateway<void>('/api/user/self', 'PUT', { display_name: displayName }),
  passkey: () => callGateway<PasskeyStatus>('/api/user/passkey'),
  passkeyBegin: () => callGateway<unknown>('/api/user/passkey/register/begin', 'POST'),
  passkeyFinish: (credential: unknown) => callGateway<void>('/api/user/passkey/register/finish', 'POST', credential),
  removePasskey: () => callGateway<void>('/api/user/passkey', 'DELETE'),
  twoFactor: () => callGateway<{ enabled: boolean; backup_codes_remaining?: number }>('/api/user/2fa/status'),
  signOut: () => callGateway<void>('/api/user/logout'),
}
