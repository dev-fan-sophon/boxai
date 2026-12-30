/**
 * Clients for the Ebox server under /ebox-api and the gateway's workspace API
 * under /api/workspace, both with the site's session cookie.
 */

import type { MeetingState } from './api-voice'
import type { VoiceFeatures } from './voice'

export type ThreadStatus = 'idle' | 'running' | 'error'

export type Thread = {
  id: string
  title: string
  model: string
  status: ThreadStatus
  space_id?: string | null
  space?: { id: string; name: string } | null
  /** Its task's number, once it is submitted. */
  number?: number | null
  created_at: number
  updated_at: number
}
/** One thread as GET /threads/:id gives it: its Space, and whether the viewer may delete it. */
export type ThreadInfo = Thread & {
  space: { id: string; name: string } | null
  can_delete: boolean
  read_only?: boolean
  /** A desk conversation nobody has submitted: it has no task yet. */
  discussing: boolean
  request: PreparedRequest | null
  withdrawn: WithdrawnFile[]
  /** The desk Ebox offers to move this private conversation to. */
  filing: string | null
}
/** The desks a private conversation can move to, and what moving to one would mean. */
export type Filing = {
  desks: { id: string; name: string }[]
  /** `readers`: everyone on the desk, or only its own people and the managers. */
  view: { space: { id: string; name: string }; files: string[]; readers: 'desk' | 'own'; restricted: boolean } | null
}
/** What Ebox filled in from a discussion, for a person to look over and submit. */
export type PreparedRequest = {
  title: string
  due_date: string | null
  note: string
  values: { field: BoxField; value: FieldValue }[]
  /** Labels of what the next step still needs. */
  missing: string[]
  /** Names of the people who can decide on it. */
  deciders: string[]
  /** Whether the reader is one of the conversation's people; others only look. */
  can_submit: boolean
  translations?: BoxDefinition['translations']
}
/** A file someone took back. A voided one was already part of a decision, so it stays readable. */
export type WithdrawnFile = { id: string; name: string; by: string; at: number; voided: boolean }
export type FoundThread = {
  id: string
  title: string
  space: { id: string; name: string } | null
  number: number | null
  stage_label: string | null
  translations?: BoxDefinition['translations']
  updated_at: number
  /** The words around the match, when it was not the title or number. */
  snippet: string | null
}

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
  /** The template its tracker came from; absent for a blank one. */
  template?: string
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
export type SpaceDetail = Space & {
  can_manage: boolean
  role: SpaceRole | null
  members: number[]
  threads: TaskCard[]
  /** Whether a complete request is submitted at once, without a card to confirm. */
  direct: boolean
}

export type OpenMeeting = { id: string; title: string; host_id: number; host_name: string; state: MeetingState; recording: boolean }

export type BoxPrincipal = string
export type BoxCondition = { field: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number } | { field: string; op: 'in' | 'not_in'; values: string[] }
export type BoxAction = {
  id: string
  label: string
  from: string[]
  to: string
  by: BoxPrincipal[]
  note?: boolean
  if?: BoxCondition
  requires?: string[]
  then?: { space?: string; template?: string }
  handover?: string
  /** A person field naming who may not take this step, such as the employee whose leave it is. */
  not_own?: string
}
export type BoxFieldType = 'text' | 'number' | 'date' | 'select' | 'person' | 'file'
/** `option_labels` are the options in the reader's words, set when the Box is localized; `options` stay the stored values. */
export type BoxField = { id: string; label: string; type: BoxFieldType; options?: string[]; option_labels?: string[] }
/** Nobody knows yet, or it does not apply; neither is zero. */
export type MissingValue = { missing: 'unknown' | 'na' }
export type FieldValue = string | number | { id: number; name: string } | { file: string; name: string } | MissingValue
export type RecordType = {
  label: string
  fields: BoxField[]
  title: string
  key: string[]
  track?: { field: string; days: number }[]
  private?: string[]
  /** Records without this field get the next number, such as TS-0012. */
  number?: { field: string; prefix: string }
}
/** The one picture that leads a desk's page and the field it reads; a desk without one shows progress. */
export type Dashboard = {
  type: 'period' | 'funnel' | 'money' | 'dates' | 'results' | 'progress' | 'away' | 'learning' | 'assets' | 'budget' | 'production'
  field?: string
  /** What the desk asks while it is empty. */
  question?: string
  /** Something people say to Ebox here. */
  example?: string
}
export type BoxDefinition = {
  self_approve?: boolean
  title: string
  privacy: 'space' | 'own'
  stages: { id: string; label: string; final?: boolean; sla_days?: number }[]
  fields: BoxField[]
  roles: { id: string; label: string }[]
  actions: BoxAction[]
  dashboard?: Dashboard
  remind_days: number[]
  template?: string
  dedupe?: string[]
  due_from?: { field: string; days: number }
  /** Each label in other languages, agreed once instead of machine-translated. */
  translations?: Partial<Record<string, Record<string, string>>>
  records?: RecordType
}
export type BoxSuggestion = {
  action?: string
  due_date?: string
  assignee?: { id: number; name: string }
  fields?: Record<string, FieldValue>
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
  fields: Record<string, FieldValue>
  suggestion: BoxSuggestion | null
  version: number
  created_at: number
  updated_at: number
  actions: {
    id: string
    label: string
    note: boolean
    /** Labels of fields still empty that the action needs. */
    missing: string[]
    /** Whom a stand-in acts for. */
    for?: string
    /** The Space the action hands the task on to, or null when the team has none. */
    then?: string | null
  }[]
  stage_at: number | null
  /** When the stage's time limit runs out (a Vietnam date), counting working days. */
  sla_due: string | null
  sla_days: number | null
  duplicate: { thread_id: string; number: number; title: string; merged: boolean } | null
  record: { id: string; number: number; title: string } | null
  project_id: string | null
  can_edit: boolean
  /** Whether the reader may take it back into discussion: nobody has decided on it yet. */
  can_return?: boolean
  /** Amounts and other details change only while the task is in its first stage. */
  /** Fields an approval read, locked once it passed. */
  locked_fields: string[]
  /** Whether the reader may accept Ebox's suggestion with their own rights. */
  can_accept?: boolean
  /** Accepting applies the field changes only; the action waits for someone who may take it. */
  accepts_changes_only?: boolean
  /** The fields every way forward needs, whoever is reading, and whether each is there or marked not applicable. */
  evidence: { label: string; filled: boolean; na?: boolean }[]
  /** Who can supply what is missing. */
  asks: { id: number; name: string }
  /** When Ebox was sent to ask them, while it still waits for their reply. */
  asked_at: number | null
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
  /** How many files in force the reader finds in its folder. */
  file_count: number
  records: SpaceRecord[]
  /** On a meetings desk: the meeting going on, then those whose minutes are being written or wait for the chair. */
  meetings?: OpenMeeting[]
  /** Tracked record dates coming up, such as permits expiring. */
  upcoming: { record_id: string; number: number; title: string; field: string; label: string; date: string }[]
  /** Sheets of records Ebox read, waiting for a manager. */
  imports: RecordImport[]
  repeats: Repeat[]
}
/** `columns` names the sheet's column behind each field; `rows` holds the first few of `count`. */
export type RecordImport = { id: string; file: string; by_name: string; columns: Record<string, string>; left_out: string[]; rows: Record<string, FieldValue>[]; count: number; skipped: number; created_at: number }
export type Rhythm = 'day' | 'week' | 'month' | 'quarter' | 'year'
/** Work that comes back by itself once a manager confirmed it. */
export type Repeat = { id: string; title: string; every: Rhythm; next_on: string; due_days: number; assignee_id: number | null; assignee_name: string | null; state: 'proposed' | 'active'; reason: string; by_id: number; by_name: string }
export type SpaceRecord = {
  id: string
  space_id: string
  number: number
  title: string
  values: Record<string, FieldValue>
  state: 'draft' | 'active' | 'archived'
  version: number
  created_by: number
  created_by_name: string
  created_at: number
  updated_at: number
  /** Fields hidden from the reader. */
  hidden: string[]
  /** Ebox's readings waiting for a person, by field. */
  proposed?: Record<string, FieldValue>
}
export type RecordValue = {
  id: number
  field: string
  value: FieldValue
  source: string | null
  source_name: string
  state: 'confirmed' | 'proposed' | 'replaced' | 'rejected'
  by_name: string
  via: 'user' | 'agent'
  created_at: number
  decided_by: string | null
}
export type RecordDetail = SpaceRecord & { history: RecordValue[]; tasks: BoxTask[] }
export type HandoverItem = {
  id: number
  kind: 'task' | 'box_role' | 'team_role' | 'space' | 'stand_in'
  ref: string
  space_id: string | null
  space_name: string
  title: string
  detail: string
  note: string
  to_id: number | null
  to_name: string | null
  state: 'pending' | 'sent' | 'accepted'
  decided_at: number | null
}
export type Handover = {
  id: string
  from_id: number
  from_name: string
  reason: string
  state: 'open' | 'closed'
  created_by_name: string
  created_at: number
  items: HandoverItem[]
}
export type Delegation = { id: string; from_id: number; from_name: string; to_id: number; to_name: string; starts: string; ends: string; note: string; created_by: string }
export type WorkCalendar = { saturday: boolean; holidays: { date: string; name: string }[] }
export type SupersedeProposal = { id: string; old_path: string; new_path: string; reason: string; author_name: string; created_at: number }
export type SpacePerson = { user_id: number; name: string; username: string; role: SpaceRole; creator: boolean; box_roles: string[]; team_roles: string[] }
export type TeamRole = { id: string; label: string }
/** A team word with its form in each language; translation, the agent, and summaries all use it. */
/** `from` marks a term Ebox worked out of the team's memory. */
export type GlossaryTerm = { id?: string; forms: Partial<Record<Language, string>>; note: string; from?: 'memory' }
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
export type FileKind = 'contract' | 'quote' | 'invoice' | 'policy' | 'form' | 'report' | 'cv' | 'employee' | 'supplier' | 'other'
export type FileEvidence = { field: string; quote: string; line: number; offset: number }
export type SourceContext = { path: string; version: number; line: number; quote: string; before: string; after: string }
/**
 * Why a model call did not go through. The first four are fixed by topping up or raising a limit;
 * work that hit one waits and resumes by itself.
 */
export type Problem = 'team_balance' | 'member_limit' | 'team_off' | 'balance' | 'busy' | 'failed'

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
    coverage?: { read: number; total: number }
    evidence?: FileEvidence[]
    checks?: {
      kind: 'policy' | 'version' | 'amount' | 'supplier' | 'duplicate' | 'record' | 'task'
      status: 'match' | 'review' | 'proposed'
      /** Ebox's words on a difference from a policy or the previous version. */
      message?: string
      /** The number of the task or record the check is about. */
      number?: number
      evidence?: FileEvidence
      reference?: FileEvidence & { file_id: string; path: string; version: number; space_id?: string }
      record_id?: string
      thread_id?: string
    }[]
  } | null
  /** What changed from the previous version. */
  changes: string | null
  /** Roles that may see it; null for everyone in the Space. */
  audience?: string[] | null
  /** A machine translation waiting for a reviewer, or one a reviewer confirmed. */
  review?: 'pending' | 'reviewed' | null
  reviewed_by?: string | null
  translation_of?: string | null
  /** A document Ebox can read that has no summary: Ebox is on it, or it is not read. */
  summary_state: 'reading' | 'unread' | null
  /** Why the last read of an unread document did not go through. */
  summary_problem: Problem | null
  /** When it was approved, such as a month's payroll sheet: from then on it is neither deleted nor moved. */
  kept_at?: number | null
}
/** A file with its desk, for the list of every desk's files. */
export type TeamFile = SpaceFile & { space: { id: string; name: string }; can_write: boolean; can_manage: boolean }
/** How the page shows a file. Images and PDFs come from their own address; `none` can only be downloaded. */
export type Preview = (
  | { kind: 'image' }
  | { kind: 'pdf' }
  | { kind: 'none' }
  | { kind: 'sheets'; sheets: { name: string; rows: string[][]; more: boolean }[] }
  | { kind: 'document'; blocks: ({ type: 'text' | 'heading'; text: string } | { type: 'table'; rows: string[][] })[]; more: boolean }
  | { kind: 'text'; text: string; markdown: boolean; more: boolean }
) & { can_edit?: boolean }
/** Changes Ebox prepared for a file, which only a person saves. */
export type FileEdit = {
  id: string
  space_id: string
  file_id: string
  path: string
  base_version: number
  note: string
  changes: { where: string; before: string; after: string }[]
  state: 'pending' | 'saved' | 'dismissed'
  decided_by: string | null
  can_decide: boolean
  /** It changes a company rule, which only an admin confirms. */
  rule: boolean
}
export type SpaceSearchHit = { path: string; file_id: string; line: number; text: string; version: number; old: boolean }
export type TemplateLang = 'vi' | 'en' | 'zh'
export type SpaceInput = { name: string; goal: string; visibility: SpaceVisibility; members: number[]; template?: string; lang?: TemplateLang }
export type TemplateFeature = 'documents' | 'limits' | 'sla' | 'dedupe' | 'dates' | 'follow_up' | 'handover' | 'private'
export type SpaceTemplate = {
  id: string
  icon: string
  name: string
  summary: string
  goal: string
  flow: string
  stages: { label: string; final: boolean; sla_days: number | null }[]
  record: string | null
  roles: string[]
  features: TemplateFeature[]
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
  /** Why a turn with `stopReason: 'error'` failed. */
  problem?: Problem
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
  /** `boxai.user`: UserEntryData; `boxai.answer`: AnswerEntryData; `boxai.withdrawn`: the file's name and who took it back. */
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
  boxAction?: string
  boxNote?: string
  version: number
  values: Record<string, string | string[] | number>
  comments: ArtifactComment[]
  action?: string
  summary: string
  by?: { id: number; name: string }
}
export type ArtifactRecord = {
  thread_id: string
  decision?: {
    spaceId: string
    number: number
    title: string
    taskVersion: number
    boxVersion: number
    stale?: boolean
    translations?: BoxDefinition['translations']
    actions: { id: string; label: string; to: string; note: boolean; missing: string[]; then?: { id: string; name: string } | null; handover?: string; allowed?: boolean; for?: string }[]
  }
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
  boxAction?: string
  boxNote?: string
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

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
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
/** Each language as its own speakers write it. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', vi: 'Tiếng Việt', zh: '中文', fr: 'Français', ru: 'Русский', ja: '日本語' }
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
  /** The voice features the team's admin has left on. */
  voice: VoiceFeatures
  /** Set on the public demo: the people a visitor can be. */
  demo: { people: { id: number; username: string }[] } | null
}

export const api = {
  me: () => request<Me>('/me'),
  models: () => request<string[]>('/models'),
  /** Saves the fields given; the others keep their value. */
  setPrefs: (prefs: Partial<Omit<Prefs, 'notify' | 'quiet'>> & { notify?: Partial<Settings['notify']>; quiet?: Partial<Settings['quiet']> }) =>
    request<Prefs>('/me/prefs', { method: 'PUT', body: JSON.stringify(prefs) }),
  /** One push to the caller's own devices; how many got it. */
  testPush: (body: string) => request<{ devices: number }>(`/push/test?body=${encodeURIComponent(body)}`, { method: 'POST' }),
  /** Each text in `lang`; null where it already is, or where it failed (listed in `failed`). `check` lists translations whose figures differ from the original. With `known`, only what needs no model comes back, and `later` lists the rest. */
  translate: (texts: string[], lang: Language, known = false) =>
    request<{ texts: (string | null)[]; failed: number[]; check: number[]; later?: number[]; problem?: Problem }>('/translate', { method: 'POST', body: JSON.stringify({ texts, lang, known }) }),
  /** Picks up the reader's work that waited for balance; the number of documents Ebox reads now. */
  resume: () => request<{ files: number }>('/resume', { method: 'POST' }),
  /** Runs a task again from where a failed turn left it. */
  retry: (id: string) => request<void>(`/threads/${id}/retry`, { method: 'POST' }),
  threads: () => request<Thread[]>('/threads'),
  thread: (id: string) => request<ThreadInfo>(`/threads/${id}`),
  createThread: (content: string, attachments: string[], model: string) =>
    request<Thread>('/threads', {
      method: 'POST',
      body: JSON.stringify({ content, attachments, model, requestId: requestId() }),
    }),
  /** In a Space, a message that mentions colleagues and not @Ebox is chat between people and comes back as `chat`. */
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
  search: (query: string) => request<FoundThread[]>(`/search?q=${encodeURIComponent(query)}`),
  /** Submits the request prepared in a discussion, which makes it a task. */
  submitRequest: (id: string) => request<BoxTask>(`/threads/${id}/submit`, { method: 'POST' }),
  dropRequest: (id: string) => request<void>(`/threads/${id}/request`, { method: 'DELETE' }),
  withdraw: (id: string, fileId: string) => request<WithdrawnFile>(`/threads/${id}/files/${fileId}/withdraw`, { method: 'POST' }),
  /** What moving a private conversation to the proposed desk, or to `space`, would mean. */
  filing: (id: string, space?: string) => request<Filing>(`/threads/${id}/filing${space ? `?space=${space}` : ''}`),
  fileThread: (id: string, space: string) => request<void>(`/threads/${id}/filing`, { method: 'POST', body: JSON.stringify({ space_id: space }) }),
  dropFiling: (id: string) => request<void>(`/threads/${id}/filing`, { method: 'DELETE' }),
  /** Every file the reader can open, on all their desks, newest first. */
  files: () => request<TeamFile[]>('/files'),
  uploadPreview: (id: string, thread?: string) => request<Preview>(`/uploads/${id}/preview${thread ? `?thread=${thread}` : ''}`),
  assetPreview: (thread: string, assetId: number) => request<Preview>(`/threads/${thread}/assets/${assetId}/preview`),
  earlier: (id: string, before: number) =>
    request<Entry[]>(`/threads/${id}/entries?before=${before}`),
}

/** `thread` lets others in a Space task open what someone sent there. */
/** A file Ebox generated in a task, readable by everyone in the task. */
export const assetUrl = (thread: string, assetId: number) => `/ebox-api/threads/${thread}/assets/${assetId}/content`
export const attachmentUrl = (id: string, thread?: string) => `/ebox-api/uploads/${id}/content${thread ? `?thread=${thread}` : ''}`

export const spaceApi = {
  list: () => request<Space[]>('/spaces'),
  templates: (lang: TemplateLang) => request<SpaceTemplate[]>(`/space-templates?lang=${lang}`),
  get: (id: string) => request<SpaceDetail>(`/spaces/${id}`),
  create: (input: SpaceInput) => request<Space>('/spaces', { method: 'POST', body: JSON.stringify(input) }),
  update: (id: string, input: SpaceInput) => request<Space>(`/spaces/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  setDirect: ({ id, name, goal, visibility }: Space, direct: boolean) =>
    request<SpaceDetail>(`/spaces/${id}`, { method: 'PATCH', body: JSON.stringify({ name, goal, visibility, direct }) }),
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
  source: (id: string, fileId: string, target: string | number) =>
    request<SourceContext>(`/spaces/${id}/files/${encodeURIComponent(fileId)}/source?${typeof target === 'string' ? 'field' : 'offset'}=${encodeURIComponent(target)}`),
  upload: (id: string, file: File, folder: string) => {
    const form = new FormData()
    form.set('file', file)
    form.set('folder', folder)
    return request<SpaceFile & { candidates: SpaceFile[] }>(`/spaces/${id}/files`, { method: 'POST', body: form })
  },
  /** Asks Ebox to read a document it has no summary for. */
  readFile: (id: string, fileId: string) => request<SpaceFile>(`/spaces/${id}/files/${fileId}/summary`, { method: 'POST' }),
  removeFile: (id: string, fileId: string) => request<void>(`/spaces/${id}/files/${fileId}`, { method: 'DELETE' }),
  versions: (id: string, fileId: string) => request<SpaceFile[]>(`/spaces/${id}/files/${fileId}/versions`),
  /** Marks a document replaced by the one at `superseded_by` (null: active again), or sets its effective date. */
  updateFile: (id: string, fileId: string, change: { superseded_by?: string | null; effective_from?: string | null; audience?: string[]; reviewed?: true; folder?: string; name?: string }) =>
    request<SpaceFile>(`/spaces/${id}/files/${fileId}`, { method: 'PATCH', body: JSON.stringify(change) }),
  preview: (id: string, fileId: string) => request<Preview>(`/spaces/${id}/files/${fileId}/preview`),
  fileEdit: (id: string, editId: string) => request<FileEdit>(`/spaces/${id}/edits/${editId}`),
  decideEdit: (id: string, editId: string, save: boolean) => request<FileEdit>(`/spaces/${id}/edits/${editId}`, { method: 'POST', body: JSON.stringify({ save }) }),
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
  get: (lang: string) => request<TeamRoles>(`/team/roles?lang=${lang}`),
  set: (roles: TeamRole[]) => request<TeamRole[]>('/team/roles', { method: 'PUT', body: JSON.stringify({ roles }) }),
  setMember: (userId: number, roles: string[]) =>
    request<string[]>(`/team/roles/members/${userId}`, { method: 'PUT', body: JSON.stringify({ roles }) }),
}

export type DeskImage = { asset_id: number; name: string }

export const boxApi = {
  get: (spaceId: string) => request<BoxState>(`/spaces/${spaceId}/box`),
  /** Images Ebox made in the desk's open tasks, by task. */
  images: (spaceId: string) => request<Record<string, DeskImage[]>>(`/spaces/${spaceId}/images`),
  /** Makes one of a task's images its result. */
  chooseImage: (spaceId: string, threadId: string, assetId: number, version: number) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/image`, { method: 'POST', body: JSON.stringify({ asset_id: assetId, version }) }),
  /** Ebox's draft of the note a step asks for; empty when it could not write one. */
  reason: (spaceId: string, threadId: string, action: string, lang: Language) =>
    request<{ text: string }>(`/spaces/${spaceId}/tasks/${threadId}/reason`, { method: 'POST', body: JSON.stringify({ action, lang }) }),
  /** Sends Ebox to ask the task's `asks` person for the fields it waits on; `content` calls @Ebox. */
  ask: (spaceId: string, threadId: string, content: string, model: string) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/ask`, { method: 'POST', body: JSON.stringify({ content, attachments: [], model, requestId: requestId() }) }),
  task: (spaceId: string, threadId: string) => request<BoxTask & { events: BoxEvent[] }>(`/spaces/${spaceId}/tasks/${threadId}`),
  act: (spaceId: string, threadId: string, action: string, version: number, note: string) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ action, version, note }),
      // A step held for undo is sent as the page closes, and has to outlive it.
      keepalive: true,
    }),
  edit: (spaceId: string, threadId: string, change: { assignee_id?: number | null; due_date?: string | null; fields?: Record<string, unknown> }, version: number) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}`, { method: 'PATCH', body: JSON.stringify({ ...change, version }) }),
  suggestion: (spaceId: string, threadId: string, accept: boolean, version: number, note?: string) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/suggestion`, { method: 'POST', body: JSON.stringify({ accept, version, note }), keepalive: true }),
  draft: (spaceId: string, threadId: string, keep: boolean) =>
    request<BoxTask | null>(`/spaces/${spaceId}/tasks/${threadId}/draft`, { method: 'POST', body: JSON.stringify({ keep }) }),
  /** Takes a submitted request back into discussion. */
  takeBack: (spaceId: string, threadId: string, version: number) =>
    request<void>(`/spaces/${spaceId}/tasks/${threadId}/return`, { method: 'POST', body: JSON.stringify({ version }) }),
  decide: (spaceId: string, version: number, publish: boolean) =>
    request<void>(`/spaces/${spaceId}/box/versions/${version}`, { method: 'POST', body: JSON.stringify({ publish }) }),
  knowledge: (spaceId: string, noteId: string, approve: boolean) =>
    request<void>(`/spaces/${spaceId}/knowledge/${noteId}`, { method: 'POST', body: JSON.stringify({ approve }) }),
  inbox: () => request<InboxTask[]>('/inbox'),
  duplicate: (spaceId: string, threadId: string, merge: boolean, version: number) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/duplicate`, { method: 'POST', body: JSON.stringify({ merge, version }) }),
  linkRecord: (spaceId: string, threadId: string, recordId: string | null) =>
    request<BoxTask>(`/spaces/${spaceId}/tasks/${threadId}/record`, { method: 'PUT', body: JSON.stringify({ record_id: recordId }) }),
  record: (spaceId: string, recordId: string) => request<RecordDetail>(`/spaces/${spaceId}/records/${recordId}`),
  addRecord: (spaceId: string, values: Record<string, unknown>, force = false) =>
    request<{ record?: RecordDetail; duplicate?: SpaceRecord }>(`/spaces/${spaceId}/records`, { method: 'POST', body: JSON.stringify({ values, force }) }),
  editRecord: (spaceId: string, recordId: string, change: { values?: Record<string, unknown>; version?: number; archive?: true; keep?: boolean }) =>
    request<RecordDetail | null>(`/spaces/${spaceId}/records/${recordId}`, { method: 'PATCH', body: JSON.stringify(change) }),
  decideValue: (spaceId: string, recordId: string, valueId: number, accept: boolean) =>
    request<RecordDetail>(`/spaces/${spaceId}/records/${recordId}/values/${valueId}`, { method: 'POST', body: JSON.stringify({ accept }) }),
}

/** Team-wide working rules: the calendar stage limits count on, stand-ins, and handovers. */
export const teamWorkApi = {
  calendar: () => request<WorkCalendar>('/team/calendar'),
  setCalendar: (calendar: WorkCalendar) => request<WorkCalendar>('/team/calendar', { method: 'PUT', body: JSON.stringify(calendar) }),
  delegations: () => request<{ delegations: Delegation[]; standing_in_for: { id: number; name: string }[] }>('/team/delegations'),
  addDelegation: (input: { from_id?: number; to_id: number; starts: string; ends: string; note: string }) =>
    request<Delegation>('/team/delegations', { method: 'POST', body: JSON.stringify(input) }),
  endDelegation: (id: string) => request<void>(`/team/delegations/${id}`, { method: 'DELETE' }),
  handovers: () => request<Handover[]>('/team/handovers'),
  startHandover: (fromId: number | undefined, reason: string) =>
    request<Handover>('/team/handovers', { method: 'POST', body: JSON.stringify({ from_id: fromId, reason }) }),
  assign: (id: string, items: number[], toId: number | null, note?: string) =>
    request<HandoverItem[]>(`/team/handovers/${id}/assign`, { method: 'POST', body: JSON.stringify({ items, to_id: toId, note }) }),
  answer: (id: string, items: number[], accept: boolean) =>
    request<HandoverItem[]>(`/team/handovers/${id}/answer`, { method: 'POST', body: JSON.stringify({ items, accept }) }),
  close: (id: string) => request<void>(`/team/handovers/${id}/close`, { method: 'POST' }),
}

export const spaceFileUrl = (spaceId: string, fileId: string) => `/ebox-api/spaces/${spaceId}/files/${fileId}/content`
/** A file's address asking to show it in the page, or to download it. */
export const fileUrlTo = (use: 'show' | 'download', url: string) => `${url}${url.includes('?') ? '&' : '?'}${use}=1`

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

/**
 * A team's short name, its address on you-box.com, made from the team's name
 * so that a newcomer names the team and nothing else. Empty when the name has
 * fewer than three Latin letters or digits to make one from.
 */
export function shortNameFrom(name: string): string {
  const short = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '')
  return short.length >= 3 ? short : ''
}

/** Creates a team from its name alone, adding a few random letters to its short name while another team or the site has that one. */
export async function createTeam(name: string): Promise<void> {
  const base = shortNameFrom(name)
  const tail = () => crypto.randomUUID().slice(0, 4)
  let shortName = base || `team-${tail()}`
  for (let attempt = 0; ; attempt += 1) {
    try {
      await workspaceApi.create(name, shortName)
      return
    } catch (error) {
      if (attempt >= 3 || !(error instanceof Error) || error.message !== 'this short name is taken') throw error
      shortName = `${base || 'team'}-${tail()}`
    }
  }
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
