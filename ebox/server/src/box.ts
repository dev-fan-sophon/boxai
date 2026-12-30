import type { GatewayUser } from './gateway.ts'
import { canSee, canWrite, spaceManagers, spaceRole } from './spaces.ts'
import { standingInFor } from './delegation.ts'
import type { Space } from './spaces.ts'
import { memberTeamRoles, teamRoleHolders } from './roles.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import { createThread, db, findThread, participants } from './store.ts'
import { addWorkdays, workCalendar, workdaysBetween } from './workdays.ts'
import { createRecord, findRecord, proposedValues } from './records.ts'
import { findProject, OWNER, projectRoles } from './projects.ts'
import { findTemplate, TEMPLATE_LANGS } from './templates.ts'
import type { Thread } from './store.ts'

/**
 * A Space's Box: its standing view of every task and the actions people take
 * on them. Each task in a Space is one thread with a number, a stage, an
 * assignee, a due date, and fields; every change is an event in its trail.
 *
 * What the Box shows and which stages and actions exist is a definition the
 * Space's agent may draft and a manager publishes. What no definition can
 * change is enforced here: only people move a task between stages, each
 * action checks who may make it, concurrent edits are refused by version,
 * and a Space set to `own` shows members only the tasks they are part of.
 */

export const DRAFT = 'draft'
const ID = /^[a-z][a-z0-9_]{0,23}$/
const DAY = 24 * 60 * 60 * 1000

export type Principal = 'requester' | 'assignee' | 'manager' | `role:${string}`
/** select: one of `options`; person: a team member; file: a file in the Space folder, such as the invoice. */
export type FieldType = 'text' | 'number' | 'date' | 'select' | 'person' | 'file'
export type BoxField = { id: string; label: string; type: FieldType; options?: string[] }
/** A value nobody knows yet, or one that does not apply. Neither is zero or empty. */
export type Missing = { missing: 'unknown' | 'na' }
export type PersonValue = { id: number; name: string }
export type FileValue = { file: string; name: string }
export type FieldValue = string | number | PersonValue | FileValue | Missing
/** A number field compared with a value, or a select field that is (or is not) one of `values`. */
export type Condition =
  | { field: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number }
  | { field: string; op: 'in' | 'not_in'; values: string[] }
export type BoxAction = {
  id: string
  label: string
  from: string[]
  to: string
  by: Principal[]
  /** The person must write a note, such as the receipt or the reason. */
  note?: boolean
  /** Only offered when the task's number field meets it, such as an amount over a limit. */
  if?: Condition
  /** Fields that must hold a value first, such as the quote file or the amount. "Not applicable" counts; "unknown" does not. */
  requires?: string[]
  /**
   * Afterwards, draft a follow-up task in another Space of the team: the one with this id, or the newest
   * whose Box came from this template. Fields with the same id carry over; that Space's people confirm it.
   */
  then?: { space?: string; template?: string }
  /** Afterwards, start handing over the work of the person in this person field, as when someone leaves. */
  handover?: string
  /**
   * Never taken by whoever asked, nor by the person in this person field, even as the assignee: leave is
   * approved by someone else.
   */
  not_own?: string
}
/**
 * The picture that leads the desk's page, and the field it reads: `period` one run at a time (the text field
 * naming the period), `funnel` people by stage (the text or select field they group by), `money` amounts by
 * stage (a number field), `dates` what falls due next (no field), `results` finished work (a file field),
 * `away` who is off when, `learning` who finished each course, `assets` things by condition, `budget` planned
 * against spent (these four read their template's own records), and `progress` every matter's way through the stages (optionally a select field whose last option is most urgent).
 */
export type Dashboard = {
  type: (typeof DASHBOARD_TYPES)[number]
  field?: string
  /** What a desk with nothing in it yet asks, such as "Who do you want to hire?". */
  question?: string
  /** A sentence someone might say to Ebox here, shown in the empty message box. */
  example?: string
}
/** The field types each picture reads; a picture not listed reads none. */
const DASHBOARD_FIELDS: Partial<Record<Dashboard['type'], FieldType[]>> = {
  period: ['text'],
  funnel: ['text', 'select'],
  money: ['number'],
  results: ['file'],
  progress: ['select'],
}
const DASHBOARD_TYPES = ['period', 'funnel', 'money', 'dates', 'results', 'progress', 'away', 'learning', 'assets', 'budget', 'production'] as const
export type BoxStage = {
  id: string
  label: string
  final?: boolean
  /** Working days a task may stay here; then its assignee and the Space's managers are told. */
  sla_days?: number
}
export const LABEL_LANGS = ['vi', 'en', 'zh', 'fr', 'ru', 'ja'] as const
export type LabelLang = (typeof LABEL_LANGS)[number]
export type BoxDefinition = {
  title: string
  /** The template it came from, so other Spaces' follow-ups find it. */
  template?: string
  /** `own`: members see only tasks they requested, are assigned, or wrote in. Managers see all. */
  privacy: 'space' | 'own'
  stages: BoxStage[]
  fields: BoxField[]
  roles: { id: string; label: string }[]
  actions: BoxAction[]
  dashboard?: Dashboard
  /** Days before the due date to remind the assignee; overdue tasks also remind managers. */
  remind_days: number[]
  /** Deadlines read from files uploaded to the Space become draft tasks, as for contracts and permits. */
  draft_from_files?: boolean
  /** Open tasks with equal values in all these fields ("requester" for who asked) are flagged as possible duplicates. */
  dedupe?: string[]
  /** The due date follows a date field, such as the start date plus 60 days for the probation review. */
  due_from?: { field: string; days: number }
  /** Each label in other languages, so every reader sees the same words: translations.zh["Mới"] = "新建". */
  translations?: Partial<Record<LabelLang, Record<string, string>>>
  /** Long-lived things the tasks are about, such as employees or candidates. */
  records?: RecordType
  /**
   * Tasks here are cases staff file and work themselves, such as candidates or contracts, not requests
   * someone makes of others: whoever files one keeps the steps their roles allow. Without it nobody
   * approves their own request.
   */
  self_approve?: boolean
}
/** A kind of record a Box keeps: its fields, which of them identify one, and which dates it tracks. */
export type RecordType = {
  label: string
  fields: BoxField[]
  /** The field shown as the record's name. */
  title: string
  /** Fields that identify one record, such as the employee number or phone; a new record with the same values is a duplicate. */
  key: string[]
  /** Date fields to watch: a draft task is made this many days before each date, such as a permit's expiry. */
  track?: { field: string; days: number }[]
  /** Fields only the Space's managers see, such as salary or ID numbers. */
  private?: string[]
  /** A text field that gets the next number when left empty, such as TS-0007. */
  number?: { field: string; prefix: string }
}

export const DEFAULT_BOX: BoxDefinition = {
  title: 'Box',
  privacy: 'space',
  stages: [
    { id: 'open', label: 'In progress' },
    { id: 'waiting', label: 'Waiting' },
    { id: 'done', label: 'Done', final: true },
    { id: 'cancelled', label: 'Cancelled', final: true },
  ],
  fields: [],
  roles: [],
  actions: [
    { id: 'wait', label: 'Waiting on someone', from: ['open'], to: 'waiting', by: ['assignee', 'manager'] },
    { id: 'resume', label: 'Resume', from: ['waiting'], to: 'open', by: ['assignee', 'manager'] },
    { id: 'complete', label: 'Mark done', from: ['open', 'waiting'], to: 'done', by: ['assignee', 'manager'] },
    { id: 'cancel', label: 'Cancel', from: ['open', 'waiting'], to: 'cancelled', by: ['requester', 'manager'], note: true },
    { id: 'reopen', label: 'Reopen', from: ['done', 'cancelled'], to: 'open', by: ['manager'] },
  ],
  remind_days: [3, 0],
  draft_from_files: true,
}

export class BoxProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

export type Task = {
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
  fields: Record<string, FieldValue>
  suggestion: Suggestion | null
  version: number
  /** When the task entered its stage, for the stage's time limit. */
  stage_at: number | null
  /** The record it is about, such as an employee. */
  record_id: string | null
  /** An open task this one may repeat, flagged when it was made; people decide. */
  duplicate_of: string | null
  /** The project under the desk's agent this task belongs to, whose people play their roles on it. */
  project_id: string | null
  created_at: number
  updated_at: number
}

/** What the agent proposed for a task; a person accepts or dismisses it. */
export type Suggestion = {
  action?: string
  due_date?: string
  assignee?: { id: number; name: string }
  fields?: Record<string, unknown>
  reason: string
  at: number
}

export type TaskEvent = {
  id: number
  thread_id: string
  actor_name: string
  via: 'user' | 'agent' | 'system'
  action: string
  detail: string
  created_at: number
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      thread_id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      workspace_id INTEGER NOT NULL,
      number INTEGER NOT NULL,
      stage TEXT NOT NULL,
      requester_id INTEGER NOT NULL,
      requester_name TEXT NOT NULL,
      assignee_id INTEGER,
      assignee_name TEXT,
      due_at INTEGER,
      fields TEXT NOT NULL DEFAULT '{}',
      suggestion TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      reminded INTEGER,
      agent_seen INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (workspace_id, number)
    );
    CREATE INDEX IF NOT EXISTS tasks_space ON tasks (space_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks (due_at);
    CREATE TABLE IF NOT EXISTS returned_tasks (
      thread_id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      number INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      space_id TEXT NOT NULL,
      actor_id INTEGER NOT NULL,
      actor_name TEXT NOT NULL,
      via TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_events_thread ON task_events (thread_id, id);
    CREATE TABLE IF NOT EXISTS box_versions (
      space_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      definition TEXT NOT NULL,
      state TEXT NOT NULL,
      author_name TEXT NOT NULL,
      via TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_by TEXT,
      PRIMARY KEY (space_id, version)
    );
    CREATE TABLE IF NOT EXISTS knowledge_drafts (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS box_roles (
      space_id TEXT NOT NULL,
      role TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (space_id, role, user_id)
    );
  `)
  // Columns added after tasks shipped: when the task entered its stage, the time-limit notice sent there,
  // the record it is about, and the open task it may repeat.
  const columns = new Set((database.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map((column) => column.name))
  for (const [name, ddl] of [
    ['stage_at', 'stage_at INTEGER'],
    ['sla_level', 'sla_level INTEGER'],
    ['record_id', 'record_id TEXT'],
    ['duplicate_of', 'duplicate_of TEXT'],
    ['project_id', 'project_id TEXT'],
  ] as const) {
    if (!columns.has(name)) database.exec(`ALTER TABLE tasks ADD COLUMN ${ddl}`)
  }
  if (!columns.has('stage_at')) database.exec('UPDATE tasks SET stage_at = updated_at')
  ready = true
  return database
}

// ---------------------------------------------------------------------------
// Definitions

function label(value: unknown, what: string, max = 60): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || Array.from(text).length > max) throw new BoxProblem(`${what} must be 1 to ${max} characters`)
  return text
}

function ids<T>(list: unknown, what: string, max: number, read: (item: Record<string, unknown>) => T & { id: string }): T[] {
  if (list === undefined) return []
  if (!Array.isArray(list) || list.length > max) throw new BoxProblem(`${what} must be a list of at most ${max}`)
  const seen = new Set<string>()
  return list.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new BoxProblem(`each of ${what} must be an object`)
    const item = read(raw as Record<string, unknown>)
    if (!ID.test(item.id) || item.id === DRAFT) throw new BoxProblem(`${what} id "${item.id}" must be lowercase letters, digits, and _`)
    if (seen.has(item.id)) throw new BoxProblem(`${what} id "${item.id}" is used twice`)
    seen.add(item.id)
    return item
  })
}

const FIELD_TYPES: FieldType[] = ['text', 'number', 'date', 'select', 'person', 'file']

function fieldList(list: unknown, what: string, max: number): BoxField[] {
  return ids(list, what, max, (item) => {
    const type = item.type
    if (typeof type !== 'string' || !FIELD_TYPES.includes(type as FieldType)) throw new BoxProblem(`a field type is ${FIELD_TYPES.join(', ')}`)
    const field: BoxField = { id: String(item.id ?? ''), label: label(item.label, 'a field label'), type: type as FieldType }
    if (type === 'select') {
      const options = Array.isArray(item.options) ? [...new Set(item.options.map((option) => label(option, 'an option', 40)))] : []
      if (options.length < 2 || options.length > 20) throw new BoxProblem(`field ${field.id}: a select field has 2 to 20 options`)
      field.options = options
    }
    return field
  })
}

/** Checks a definition the agent or a person wrote, and returns it in canonical form. */
export function validateBox(input: unknown): BoxDefinition {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BoxProblem('the definition must be an object')
  const raw = input as Record<string, unknown>
  const stages = ids(raw.stages, 'stages', 12, (item) => {
    const stage: BoxStage = { id: String(item.id ?? ''), label: label(item.label, 'a stage label') }
    if (item.final === true) stage.final = true
    if (item.sla_days !== undefined && item.sla_days !== null) {
      if (!Number.isInteger(item.sla_days) || (item.sla_days as number) < 1 || (item.sla_days as number) > 90) {
        throw new BoxProblem(`stage ${stage.id}: sla_days is a whole number of working days from 1 to 90`)
      }
      if (!stage.final) stage.sla_days = item.sla_days as number
    }
    return stage
  })
  if (stages.length < 2) throw new BoxProblem('a Box needs at least two stages')
  if (stages[0]?.final) throw new BoxProblem('the first stage is where new tasks start; it cannot be final')
  if (!stages.some((stage) => stage.final)) throw new BoxProblem('at least one stage must be final')
  const stageIds = new Set(stages.map((stage) => stage.id))
  const fields = fieldList(raw.fields, 'fields', 16)
  const fieldOf = (id: unknown, what: string, types?: FieldType[]) => {
    const field = fields.find((candidate) => candidate.id === id)
    if (!field || (types && !types.includes(field.type))) throw new BoxProblem(`${what} must name a${types ? ` ${types.join(' or ')}` : ''} field`)
    return field
  }
  const roles = ids(raw.roles, 'roles', 8, (item) => ({ id: String(item.id ?? ''), label: label(item.label, 'a role label') }))
  const principals = new Set<string>(['requester', 'assignee', 'manager', ...roles.map((role) => `role:${role.id}`)])
  const actions = ids(raw.actions, 'actions', 24, (item) => {
    const from = Array.isArray(item.from) ? item.from.map(String) : []
    const by = Array.isArray(item.by) ? item.by.map(String) : []
    const to = String(item.to ?? '')
    if (from.length === 0 || from.some((stage) => !stageIds.has(stage))) throw new BoxProblem(`action ${String(item.id)}: from must list known stages`)
    if (!stageIds.has(to)) throw new BoxProblem(`action ${String(item.id)}: to must be a known stage`)
    if (by.length === 0 || by.some((who) => !principals.has(who))) {
      throw new BoxProblem(`action ${String(item.id)}: by takes requester, assignee, manager, or role:<a declared role>`)
    }
    const action: BoxAction = { id: String(item.id ?? ''), label: label(item.label, 'an action label'), from, to, by: by as Principal[] }
    if (item.note === true) action.note = true
    if (item.if !== undefined) {
      const condition = item.if as Record<string, unknown>
      const field = fields.find((candidate) => candidate.id === condition?.field)
      if (condition?.op === 'in' || condition?.op === 'not_in') {
        if (!field || field.type !== 'select') throw new BoxProblem(`action ${action.id}: if with in or not_in needs a select field`)
        const values = Array.isArray(condition.values) ? condition.values.map(String).filter((value) => field.options!.includes(value)) : []
        if (values.length === 0) throw new BoxProblem(`action ${action.id}: if.values lists options of ${field.id}`)
        action.if = { field: field.id, op: condition.op, values }
      } else {
        if (!field || field.type !== 'number') throw new BoxProblem(`action ${action.id}: if needs a number field`)
        if (!['gt', 'gte', 'lt', 'lte'].includes(String(condition.op))) throw new BoxProblem(`action ${action.id}: if.op is gt, gte, lt, lte, in, or not_in`)
        if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) throw new BoxProblem(`action ${action.id}: if.value must be a number`)
        action.if = { field: field.id, op: condition.op as 'gt' | 'gte' | 'lt' | 'lte', value: condition.value }
      }
    }
    if (item.requires !== undefined) {
      if (!Array.isArray(item.requires) || item.requires.length > 8) throw new BoxProblem(`action ${action.id}: requires lists up to 8 fields`)
      action.requires = [...new Set(item.requires.map((id) => fieldOf(id, `action ${action.id}: requires`).id))]
    }
    if (item.then !== undefined && item.then !== null) {
      const then = item.then as Record<string, unknown>
      const space = typeof then.space === 'string' && then.space.trim() ? then.space.trim().slice(0, 64) : undefined
      const template = typeof then.template === 'string' && ID.test(then.template) ? then.template : undefined
      if (!space && !template) throw new BoxProblem(`action ${action.id}: then names a space id or a template`)
      action.then = space ? { space } : { template }
    }
    if (item.handover !== undefined) action.handover = fieldOf(item.handover, `action ${action.id}: handover`, ['person']).id
    if (item.not_own !== undefined) action.not_own = fieldOf(item.not_own, `action ${action.id}: not_own`, ['person']).id
    return action
  })
  const dedupe = Array.isArray(raw.dedupe)
    ? [...new Set(raw.dedupe.map((id) => (id === 'requester' ? 'requester' : fieldOf(id, 'dedupe').id)))].slice(0, 4)
    : []
  let dueFrom: BoxDefinition['due_from']
  if (raw.due_from !== undefined && raw.due_from !== null) {
    const rule = raw.due_from as Record<string, unknown>
    const field = fieldOf(rule.field, 'due_from.field', ['date'])
    const days = Number(rule.days)
    if (!Number.isInteger(days) || Math.abs(days) > 730) throw new BoxProblem('due_from.days is a whole number of days within two years')
    dueFrom = { field: field.id, days }
  }
  const translations: NonNullable<BoxDefinition['translations']> = {}
  if (raw.translations && typeof raw.translations === 'object') {
    for (const [lang, table] of Object.entries(raw.translations as Record<string, unknown>)) {
      if (!LABEL_LANGS.includes(lang as LabelLang) || !table || typeof table !== 'object') continue
      const entries = Object.entries(table as Record<string, unknown>)
        .filter(([key, value]) => typeof value === 'string' && value.trim() && key.length <= 80 && value.length <= 80)
        .slice(0, 300)
      if (entries.length > 0) translations[lang as LabelLang] = Object.fromEntries(entries.map(([key, value]) => [key, (value as string).trim()]))
    }
  }
  let records: RecordType | undefined
  if (raw.records !== undefined && raw.records !== null) {
    const kind = raw.records as Record<string, unknown>
    const recordFields = fieldList(kind.fields, 'record fields', 24)
    if (recordFields.length === 0) throw new BoxProblem('records need at least one field')
    const recordField = (id: unknown, what: string, types?: FieldType[]) => {
      const field = recordFields.find((candidate) => candidate.id === id)
      if (!field || (types && !types.includes(field.type))) throw new BoxProblem(`records.${what} must name a${types ? ` ${types.join(' or ')}` : ''} record field`)
      return field.id
    }
    const key = Array.isArray(kind.key) ? [...new Set(kind.key.map((id) => recordField(id, 'key')))].slice(0, 3) : []
    const track = Array.isArray(kind.track)
      ? kind.track.slice(0, 6).map((rule) => {
          const days = Number((rule as Record<string, unknown>)?.days)
          if (!Number.isInteger(days) || days < 0 || days > 365) throw new BoxProblem('records.track days is 0 to 365')
          return { field: recordField((rule as Record<string, unknown>)?.field, 'track', ['date']), days }
        })
      : []
    const hidden = Array.isArray(kind.private) ? [...new Set(kind.private.map((id) => recordField(id, 'private')))] : []
    records = {
      label: label(kind.label, 'the record label'),
      fields: recordFields,
      title: recordField(kind.title ?? recordFields[0]!.id, 'title', ['text']),
      key,
      ...(track.length > 0 ? { track } : {}),
      ...(hidden.length > 0 ? { private: hidden } : {}),
    }
    const number = kind.number as Record<string, unknown> | undefined
    if (number) {
      const prefix = String(number.prefix ?? '')
      if (!/^[\p{L}\d_-]{1,8}$/u.test(prefix)) throw new BoxProblem('records.number.prefix is 1 to 8 letters, digits, - or _')
      records.number = { field: recordField(number.field, 'number.field', ['text']), prefix }
    }
  }
  let dashboard: Dashboard | undefined
  if (raw.dashboard !== undefined && raw.dashboard !== null) {
    const picture = raw.dashboard as Record<string, unknown>
    const type = DASHBOARD_TYPES.find((item) => item === picture.type)
    if (!type) throw new BoxProblem(`dashboard.type is ${DASHBOARD_TYPES.join(', ')}`)
    const reads = DASHBOARD_FIELDS[type]
    dashboard = { type }
    // Progress shows without a field; every other picture that reads one has nothing to draw without it.
    if (reads && (type !== 'progress' || (picture.field !== undefined && picture.field !== null))) dashboard.field = fieldOf(picture.field, `dashboard.field for ${type}`, reads).id
    if (picture.question) dashboard.question = label(picture.question, 'dashboard.question', 80)
    if (picture.example) dashboard.example = label(picture.example, 'dashboard.example', 80)
  }
  const remind = Array.isArray(raw.remind_days) ? raw.remind_days : []
  if (remind.length > 5 || remind.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 90)) {
    throw new BoxProblem('remind_days holds up to 5 whole days from 0 to 90')
  }
  return {
    title: label(raw.title ?? 'Box', 'the title', 80),
    privacy: raw.privacy === 'own' ? 'own' : 'space',
    stages,
    fields,
    roles,
    actions,
    ...(dashboard ? { dashboard } : {}),
    remind_days: [...new Set(remind as number[])].sort((a, b) => b - a),
    ...(raw.draft_from_files === true ? { draft_from_files: true } : {}),
    ...(raw.self_approve === true ? { self_approve: true } : {}),
    ...(typeof raw.template === 'string' && ID.test(raw.template) ? { template: raw.template } : {}),
    ...(dedupe.length > 0 ? { dedupe } : {}),
    ...(dueFrom ? { due_from: dueFrom } : {}),
    ...(Object.keys(translations).length > 0 ? { translations } : {}),
    ...(records ? { records } : {}),
  }
}

export type BoxVersion = {
  version: number
  definition: BoxDefinition
  state: 'draft' | 'published' | 'discarded'
  author_name: string
  via: 'user' | 'agent'
  note: string
  created_at: number
  decided_by: string | null
}

function versionRow(row: Record<string, unknown> | undefined): BoxVersion | undefined {
  if (!row) return undefined
  // Definitions stored before desks had one leading picture listed `views`, which no page shows any more.
  const { views: _views, ...definition } = JSON.parse(String(row.definition)) as BoxDefinition & { views?: unknown }
  return { ...(row as unknown as BoxVersion), definition: withToDos(withDashboard(definition)) }
}

/**
 * A definition stored without a dashboard shows its template's, with that template's wording in every
 * language. When the team has since removed the field the picture reads, the desk shows progress.
 */
function withDashboard(definition: BoxDefinition): BoxDefinition {
  const template = definition.dashboard ? undefined : findTemplate(definition.template)
  if (!template) return definition
  // A template's Box is stored in one language and carries the others as translations.
  const source = template.box(TEMPLATE_LANGS.find((lang) => !definition.translations?.[lang]) ?? 'en')
  const { field: id, ...words } = source.dashboard!
  const field = definition.fields.find((item) => item.id === id)
  const readable = id === undefined || (field !== undefined && DASHBOARD_FIELDS[words.type]?.includes(field.type))
  const translations = { ...definition.translations }
  for (const [lang, table] of Object.entries(source.translations ?? {}) as [LabelLang, Record<string, string>][]) {
    const wording = Object.fromEntries([words.question, words.example].flatMap((text) => (text && table[text] ? [[text, table[text]]] : [])))
    translations[lang] = { ...wording, ...translations[lang] }
  }
  return { ...definition, dashboard: readable ? source.dashboard : { ...words, type: 'progress' }, translations }
}

/** A meetings desk stored before meetings gave out to-dos gains the step that finishes one. */
function withToDos(definition: BoxDefinition): BoxDefinition {
  if (definition.template !== 'meetings' || definition.actions.some((action) => action.id === 'finish') || definition.stages.some((stage) => stage.id === 'done')) return definition
  if (!definition.stages.some((stage) => stage.id === 'scheduled')) return definition
  const source = findTemplate('meetings')!.box(TEMPLATE_LANGS.find((lang) => !definition.translations?.[lang]) ?? 'en')
  const stage = source.stages.find((item) => item.id === 'done')!
  const action = source.actions.find((item) => item.id === 'finish')!
  const translations = { ...definition.translations }
  for (const [lang, table] of Object.entries(source.translations ?? {}) as [LabelLang, Record<string, string>][]) {
    translations[lang] = { [stage.label]: table[stage.label]!, [action.label]: table[action.label]!, ...translations[lang] }
  }
  return { ...definition, stages: [...definition.stages, stage], actions: [...definition.actions, action], translations }
}

/** The definition in force before `version` was published. */
function previousDefinition(spaceId: string, version: number): BoxDefinition {
  const row = versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'published' AND version < ? ORDER BY version DESC LIMIT 1`)
      .get(spaceId, version) as Record<string, unknown> | undefined
  )
  return row?.definition ?? DEFAULT_BOX
}

/** The definition in force: the newest published one, or the default. */
export function boxOf(spaceId: string): { version: number; definition: BoxDefinition } {
  const row = versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'published' ORDER BY version DESC LIMIT 1`)
      .get(spaceId) as Record<string, unknown> | undefined
  )
  return row ? { version: row.version, definition: row.definition } : { version: 0, definition: DEFAULT_BOX }
}

export function boxDraft(spaceId: string): BoxVersion | undefined {
  return versionRow(
    store()
      .prepare(`SELECT * FROM box_versions WHERE space_id = ? AND state = 'draft' ORDER BY version DESC LIMIT 1`)
      .get(spaceId) as Record<string, unknown> | undefined
  )
}

/** Stores a definition as a draft. Only a manager's publish puts it in force. */
export function draftBox(spaceId: string, input: unknown, author: { name: string; via: 'user' | 'agent' }, note = ''): BoxVersion {
  const definition = validateBox(input)
  const database = store()
  const { next } = database
    .prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM box_versions WHERE space_id = ?')
    .get(spaceId) as { next: number }
  database.prepare(`UPDATE box_versions SET state = 'discarded' WHERE space_id = ? AND state = 'draft'`).run(spaceId)
  database
    .prepare('INSERT INTO box_versions (space_id, version, definition, state, author_name, via, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(spaceId, next, JSON.stringify(definition), 'draft', author.name, author.via, note.slice(0, 2000), Date.now())
  return boxDraft(spaceId)!
}

export function decideBox(user: GatewayUser, space: Space, version: number, publish: boolean): BoxVersion {
  if (spaceRole(user, space) !== 'manager') throw new BoxProblem('only the space’s managers publish its Box', 403)
  const draft = boxDraft(space.id)
  if (!draft || draft.version !== version) throw new BoxProblem('this draft is no longer pending', 409)
  store()
    .prepare('UPDATE box_versions SET state = ?, decided_by = ? WHERE space_id = ? AND version = ?')
    .run(publish ? 'published' : 'discarded', user.username, space.id, version)
  if (publish) {
    // Tasks in a stage the new Box drops move to its first stage, or its first final one if they were finished,
    // so renaming or merging stages never strands work. Deleted tasks are left alone.
    const before = previousDefinition(space.id, version)
    const next = draft.definition
    const kept = new Set(next.stages.map((stage) => stage.id))
    const open = next.stages[0]!
    const closed = next.stages.find((stage) => stage.final) ?? open
    const stranded = store()
      .prepare(
        `SELECT t.thread_id FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.space_id = ? AND t.stage != ? AND th.deleted = 0`
      )
      .all(space.id, DRAFT) as { thread_id: string }[]
    for (const { thread_id } of stranded) {
      const task = findTask(thread_id)!
      if (kept.has(task.stage)) continue
      const old = before.stages.find((stage) => stage.id === task.stage)
      const target = old?.final ? closed : open
      const moved = bump(task, { stage: target.id, stage_at: Date.now(), sla_level: null })
      record(moved, { id: user.id, name: user.username, via: 'user' }, 'restage', `${old?.label ?? task.stage} → ${target.label}`)
    }
  }
  return versionRow(
    store().prepare('SELECT * FROM box_versions WHERE space_id = ? AND version = ?').get(space.id, version) as Record<string, unknown>
  )!
}

export function boxHistory(spaceId: string): BoxVersion[] {
  return (
    store().prepare('SELECT * FROM box_versions WHERE space_id = ? ORDER BY version DESC LIMIT 20').all(spaceId) as Record<string, unknown>[]
  ).map((row) => versionRow(row)!)
}

// ---------------------------------------------------------------------------
// Roles

export function boxRoles(spaceId: string): { role: string; user_id: number }[] {
  return store().prepare('SELECT role, user_id FROM box_roles WHERE space_id = ?').all(spaceId) as { role: string; user_id: number }[]
}

/** The roles one person plays in a Space: the team roles they hold, and the ones its managers gave them there. */
export function rolesIn(space: { id: string; workspace_id: number }, userId: number): string[] {
  const own = boxRoles(space.id).filter((row) => row.user_id === userId).map((row) => row.role)
  return [...new Set([...memberTeamRoles(space.workspace_id, userId), ...own])]
}

export function setBoxRoles(spaceId: string, userId: number, roles: string[]): void {
  const database = store()
  database.prepare('DELETE FROM box_roles WHERE space_id = ? AND user_id = ?').run(spaceId, userId)
  const insert = database.prepare('INSERT INTO box_roles (space_id, role, user_id) VALUES (?, ?, ?)')
  for (const role of new Set(roles)) if (ID.test(role)) insert.run(spaceId, role, userId)
}

// ---------------------------------------------------------------------------
// Tasks

const COLUMNS = `t.thread_id, t.space_id, t.number, th.title, t.stage, t.requester_id, t.requester_name, t.assignee_id,
  t.assignee_name, t.due_at, t.fields, t.suggestion, t.version, t.stage_at, t.record_id, t.duplicate_of, t.project_id, t.created_at, t.updated_at`

function toTask(row: Record<string, unknown>): Task {
  return {
    ...(row as unknown as Task),
    fields: JSON.parse(String(row.fields || '{}')) as Task['fields'],
    suggestion: row.suggestion ? (JSON.parse(String(row.suggestion)) as Suggestion) : null,
  }
}

export function findTask(threadId: string): Task | undefined {
  const row = store()
    .prepare(`SELECT ${COLUMNS} FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.thread_id = ? AND th.deleted = 0`)
    .get(threadId) as Record<string, unknown> | undefined
  return row ? toTask(row) : undefined
}

function insertTask(thread: Thread, space: Space, stage: string, requester: { id: number; name: string }, due: number | null): Task {
  const database = store()
  const own = !database.isTransaction
  if (own) database.exec('BEGIN IMMEDIATE')
  try {
    const { next } = database
      .prepare(
        `SELECT COALESCE((SELECT number FROM returned_tasks WHERE thread_id = ?1),
           (SELECT COALESCE(MAX(number), 0) + 1 FROM (SELECT number FROM tasks WHERE workspace_id = ?2 UNION ALL SELECT number FROM returned_tasks WHERE workspace_id = ?2))) AS next`
      )
      .get(thread.id, space.workspace_id) as { next: number }
    database.prepare('DELETE FROM returned_tasks WHERE thread_id = ?').run(thread.id)
    const now = Date.now()
    database
      .prepare(
        `INSERT INTO tasks (thread_id, space_id, workspace_id, number, stage, requester_id, requester_name, due_at, stage_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(thread.id, space.id, space.workspace_id, next, stage, requester.id, requester.name, due, now, now, now)
    if (own) database.exec('COMMIT')
  } catch (error) {
    if (own) database.exec('ROLLBACK')
    throw error
  }
  return findTask(thread.id)!
}

/** Records a Space thread as a task, in the Box's first stage. */
export function startTask(thread: Thread, space: Space, requester: { id: number; name: string }, due: string | null = null, note = ''): Task {
  const existing = findTask(thread.id)
  if (existing) return existing
  const task = insertTask(thread, space, boxOf(space.id).definition.stages[0]!.id, requester, parseDue(due))
  record(task, { id: requester.id, name: requester.name, via: 'user' }, 'create', note.slice(0, 1000))
  return flagDuplicate(task, boxOf(space.id).definition)
}

/** Whether anyone but its requester has moved this task on, so it is a record others rely on. */
function movedByOthers(task: Task): boolean {
  return (
    store()
      .prepare(
        `SELECT 1 FROM task_events WHERE thread_id = ? AND via = 'user' AND actor_id != ? AND action NOT IN ('create', 'edit', 'dismiss', 'ask', 'answer', 'return', 'withdraw_file') LIMIT 1`
      )
      .get(task.thread_id, task.requester_id) !== undefined
  )
}

/**
 * Whether `user` may take a task back into discussion: its requester or a manager, while nobody has decided
 * anything on it. Work made by a project, an import, or a meeting is never a request someone takes back.
 */
export function canReturn(user: GatewayUser, space: Space, task: Task): boolean {
  const { definition } = boxOf(space.id)
  if (task.stage === DRAFT || task.project_id || isFinal(definition, task.stage)) return false
  if (['meetings', 'payroll', 'training'].includes(definition.template ?? '')) return false
  const waiting = task.stage === definition.stages[0]!.id || definition.actions.some((action) => action.id === 'submit' && action.to === task.stage)
  if (!waiting || !canWrite(user, space)) return false
  return (task.requester_id === user.id || spaceRole(user, space) === 'manager') && !movedByOthers(task)
}

/** Takes a request back: the conversation goes on without a task, and keeps its number for when it is submitted again. */
export function returnTask(user: GatewayUser, space: Space, task: Task, version: unknown): void {
  checkVersion(task, version)
  if (!canReturn(user, space, task)) throw new BoxProblem('this task can no longer be taken back', 409)
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    record(task, { id: user.id, name: user.username, via: 'user' }, 'return', '')
    database.prepare('INSERT OR REPLACE INTO returned_tasks (thread_id, workspace_id, number) VALUES (?, ?, ?)').run(task.thread_id, space.workspace_id, task.number)
    database.prepare('UPDATE tasks SET duplicate_of = NULL WHERE duplicate_of = ?').run(task.thread_id)
    database.prepare('DELETE FROM tasks WHERE thread_id = ?').run(task.thread_id)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

type Actor = { id: number; name: string; via: 'user' | 'agent' | 'system' }

/** Called after every recorded step on a task, inside its transaction when it has one. */
const listeners: ((task: Task) => void)[] = []
export const onTaskStep = (listener: (task: Task) => void): void => void listeners.push(listener)

function record(task: Task, actor: Actor, action: string, detail: string): void {
  store()
    .prepare('INSERT INTO task_events (thread_id, space_id, actor_id, actor_name, via, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(task.thread_id, task.space_id, actor.id, actor.name, actor.via, action, detail.slice(0, 4000), Date.now())
  for (const listener of listeners) listener(task)
}

/** Someone sent Ebox to ask for the fields a task's next step waits on; the history keeps who and when, so nobody asks twice. */
export function noteAsk(task: Task, actor: { id: number; name: string }, fields: string): void {
  record(task, { ...actor, via: 'user' }, 'ask', fields)
}

/** The person Ebox asked has replied; their reply went to Ebox. */
export function noteAnswer(task: Task, actor: { id: number; name: string }): void {
  record(task, { ...actor, via: 'user' }, 'answer', '')
}

/** When Ebox was sent to ask for a task's missing fields and no reply has come since, else null. */
export function askedAt(threadId: string): number | null {
  const last = store()
    .prepare("SELECT action, created_at FROM task_events WHERE thread_id = ? AND action IN ('ask', 'answer') ORDER BY id DESC LIMIT 1")
    .get(threadId) as { action: string; created_at: number } | undefined
  return last?.action === 'ask' ? last.created_at : null
}

/** Who can say what a task still lacks: whoever handles it, else the person who asked for it. */
export function askTarget(task: Task): { id: number; name: string } {
  return task.assignee_id ? { id: task.assignee_id, name: task.assignee_name ?? '' } : { id: task.requester_id, name: task.requester_name }
}

export function taskEvents(threadId: string, limit = 100): TaskEvent[] {
  return (
    store()
      .prepare('SELECT id, thread_id, actor_name, via, action, detail, created_at FROM task_events WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
      .all(threadId, limit) as TaskEvent[]
  ).reverse()
}

/** Events people made since the agent last read the task, for its next run. */
export function unseenEvents(threadId: string): TaskEvent[] {
  const task = store().prepare('SELECT agent_seen FROM tasks WHERE thread_id = ?').get(threadId) as { agent_seen: number } | undefined
  if (!task) return []
  const rows = store()
    .prepare(`SELECT id, thread_id, actor_name, via, action, detail, created_at FROM task_events WHERE thread_id = ? AND id > ? AND via != 'agent' ORDER BY id`)
    .all(threadId, task.agent_seen) as TaskEvent[]
  const last = store().prepare('SELECT MAX(id) AS id FROM task_events WHERE thread_id = ?').get(threadId) as { id: number | null }
  store().prepare('UPDATE tasks SET agent_seen = ? WHERE thread_id = ?').run(last.id ?? 0, threadId)
  return rows
}

/**
 * Brings a task in line with what a person just did elsewhere on the desk, such as confirming an import:
 * its fields, and its stage when that changed. The history says who did it.
 */
export function syncTask(task: Task, actor: { id: number; name: string }, change: { fields: Record<string, FieldValue | null>; stage?: string }, detail: string): Task {
  const definition = boxOf(task.space_id).definition
  const moved = change.stage !== undefined && change.stage !== task.stage
  const next = bump(task, {
    fields: JSON.stringify(readFields(definition, change.fields, task.fields)),
    ...(moved ? { stage: change.stage, stage_at: Date.now(), sla_level: null, reminded: null, suggestion: null } : {}),
  })
  const named = (id: string) => definition.stages.find((stage) => stage.id === id)?.label ?? id
  record(next, { ...actor, via: 'user' }, moved ? 'restage' : 'edit', [moved ? `${named(task.stage)} → ${named(change.stage!)}` : '', detail].filter(Boolean).join(' · '))
  return flagDuplicate(next, definition)
}

const isFinal = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

/**
 * Everyone a task's change concerns: requester, assignee, and whoever wrote in it; in a project,
 * also its people who may take a next step now (owners, and those whose project role an action names).
 */
export function taskAudience(task: Task): number[] {
  const next = boxOf(task.space_id).definition.actions.filter((action) => action.from.includes(task.stage))
  const project = (task.project_id ? (findProject(task.project_id)?.people ?? []) : [])
    .map((person) => person.user_id)
    .filter((userId) => projectParts(task, userId).some((part) => next.some((action) => action.by.includes(part as Principal))))
  return [
    ...new Set([task.requester_id, ...(task.assignee_id ? [task.assignee_id] : []), ...participants(task.thread_id).map((person) => person.user_id), ...project]),
  ]
}

/** Whether `user` may see `task`: anyone in the Space, unless the Box is `own`. */
export function canSeeTask(user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition): boolean {
  if (!canSee(user, space)) return false
  if (definition.privacy === 'space' || spaceRole(user, space) === 'manager') return true
  return isParty(definition, rolesIn(space, user.id), task.thread_id, user.id)
}

/** Whether someone may open a desk conversation, task or discussion, by the desk's rule. */
export function canSeeConversation(user: GatewayUser, space: Space, threadId: string): boolean {
  const task = findTask(threadId)
  if (task) return canSeeTask(user, space, task)
  const { definition } = boxOf(space.id)
  return canSee(user, space) && (definition.privacy === 'space' || spaceRole(user, space) === 'manager' || isParty(definition, [], threadId, user.id))
}

/**
 * Whether someone is one of a matter's own people: who asked, who handles it, who wrote in it, its project's
 * people, and, once it is submitted, whoever a step of the desk names, such as the director who approves.
 */
export function isParty(definition: BoxDefinition, roles: string[], threadId: string, userId: number): boolean {
  if (participants(threadId).some((person) => person.user_id === userId)) return true
  const task = findTask(threadId)
  if (!task) return findThread(threadId)?.user_id === userId
  if (task.requester_id === userId || task.assignee_id === userId) return true
  if (task.project_id && projectRoles(task.project_id, userId).length > 0) return true
  return roles.some((role) => definition.actions.some((action) => action.by.includes(`role:${role}`)))
}

/** The parts `user` plays on `task`, which actions name in `by`. */
function principals(user: GatewayUser, space: Space, task: Task): Set<string> {
  const result = new Set<string>()
  const role = spaceRole(user, space)
  if (!role || role === 'viewer') return result
  if (task.requester_id === user.id) result.add('requester')
  if (task.assignee_id === user.id) result.add('assignee')
  if (role === 'manager') result.add('manager')
  for (const id of rolesIn(space, user.id)) result.add(`role:${id}`)
  for (const part of projectParts(task, user.id)) result.add(part)
  return result
}

/**
 * The roles a person plays on a task through its project: the Box roles the project gave them,
 * and for its owners every role the Box's actions name. Nothing outside the project.
 */
function projectParts(task: Task, userId: number): string[] {
  if (!task.project_id) return []
  const roles = projectRoles(task.project_id, userId)
  if (!roles.includes(OWNER)) return roles.map((role) => `role:${role}`)
  return [...new Set(boxOf(task.space_id).definition.actions.flatMap((action) => action.by.filter((who) => who.startsWith('role:'))))]
}

function meets(task: Task, condition: Condition | undefined): boolean {
  if (!condition) return true
  if (condition.op === 'in' || condition.op === 'not_in') {
    const value = task.fields[condition.field]
    const inside = typeof value === 'string' && condition.values.includes(value)
    return condition.op === 'in' ? inside : !inside
  }
  const value = Number(task.fields[condition.field])
  if (!Number.isFinite(value)) return false
  if (condition.op === 'gt') return value > condition.value
  if (condition.op === 'gte') return value >= condition.value
  if (condition.op === 'lt') return value < condition.value
  if (condition.op === 'lte') return value <= condition.value
  return false
}

/** The parts a person stands in for while someone is away: what the absent person plays on `task`, except on their own request. */
function delegated(user: GatewayUser, space: Space, task: Task): Map<string, string> {
  const result = new Map<string, string>()
  const role = spaceRole(user, space)
  if (!role || role === 'viewer') return result
  for (const away of standingInFor(space.workspace_id, user.id)) {
    if (away.id === task.requester_id || user.id === task.requester_id) continue
    const parts = [
      ...(task.assignee_id === away.id ? ['assignee'] : []),
      ...(spaceManagers(space).includes(away.id) ? ['manager'] : []),
      ...rolesIn(space, away.id).map((id) => `role:${id}`),
      ...projectParts(task, away.id),
    ]
    for (const part of parts) if (!result.has(part)) result.set(part, away.name)
  }
  return result
}

function ownActions(user: GatewayUser, space: Space, task: Task, definition: BoxDefinition): BoxAction[] {
  const mine = principals(user, space, task)
  // Nobody approves or pays their own request: as its requester, an action is yours
  // only when it names the requester or you are the task's assignee.
  if (task.requester_id === user.id && !definition.self_approve) for (const who of [...mine]) if (who === 'manager' || who.startsWith('role:')) mine.delete(who)
  // A role whose only holder is the requester would leave the request with nobody to approve it:
  // then the Space's managers stand in for that role.
  if ((task.requester_id !== user.id || definition.self_approve) && mine.has('manager')) {
    const holders = [...boxRoles(space.id), ...teamRoleHolders(space.workspace_id)]
    for (const action of definition.actions) {
      for (const who of action.by) {
        if (!who.startsWith('role:')) continue
        const role = who.slice(5)
        if (!holders.some((row) => row.role === role && row.user_id !== task.requester_id)) mine.add(who)
      }
    }
  }
  return definition.actions.filter((action) => action.from.includes(task.stage) && action.by.some((who) => mine.has(who)) && meets(task, action.if))
}

/** An action kept from the person it is about: whoever asked, or whom the action's person field names. */
function isOwn(user: { id: number }, task: Task, action: BoxAction): boolean {
  if (!action.not_own) return false
  const about = task.fields[action.not_own]
  return task.requester_id === user.id || (typeof about === 'object' && 'id' in about && about.id === user.id)
}

/** The actions `user` may take on `task` now, for the buttons the Box shows; `for` names whom a stand-in acts for. */
export function allowedActions(user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition): (BoxAction & { for?: string })[] {
  if (task.stage === DRAFT) return []
  const own = ownActions(user, space, task, definition).filter((action) => !isOwn(user, task, action))
  const standIn = delegated(user, space, task)
  const extra = definition.actions
    .filter((action) => !own.includes(action) && !isOwn(user, task, action) && action.from.includes(task.stage) && meets(task, action.if))
    .flatMap((action) => {
      const part = action.by.find((who) => standIn.has(who))
      return part ? [{ ...action, for: standIn.get(part)! }] : []
    })
  return [...own, ...extra]
}

export const isFinalStage = (definition: BoxDefinition, stage: string): boolean => definition.stages.find((item) => item.id === stage)?.final === true

/** Whether an open task waits for `user`: theirs to do, to decide, or a draft of theirs to keep. */
export function waitsFor(user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition): boolean {
  if (task.stage === DRAFT) return task.requester_id === user.id
  if (isFinalStage(definition, task.stage)) return false
  return task.assignee_id === user.id || task.suggestion !== null || waitingActions(user, space, task, definition).length > 0
}
export const waitingActions = (user: GatewayUser, space: Space, task: Task, definition = boxOf(space.id).definition) =>
  allowedActions(user, space, task, definition).filter((action) => action.id !== 'cancel')

/**
 * Whether `user` may edit the task's due date and fields. The requester edits
 * only while the task is in its first stage, so an approved amount cannot
 * change behind its approver; nobody edits a finished task.
 */
export function canEditTask(user: GatewayUser, space: Space, task: Task): boolean {
  const definition = boxOf(space.id).definition
  if (isFinal(definition, task.stage)) return false
  const mine = principals(user, space, task)
  if (mine.has('manager') || mine.has('assignee')) return true
  const standIn = delegated(user, space, task)
  if (standIn.has('manager') || standIn.has('assignee')) return true
  return mine.has('requester') && (task.stage === DRAFT || task.stage === definition.stages[0]!.id)
}

/**
 * The fields of a task nobody may change now. What an approval reads, such as the amount an amount
 * limit compares, locks once no such approval lies ahead: an approved amount stays what is paid. Until
 * then (a draft, the first stage, or comparing quotes before approval) nothing is locked, and other
 * fields, such as the invoice a later step needs, stay open until the task finishes.
 */
export function lockedFields(definition: BoxDefinition, task: Task): string[] {
  if (task.stage === DRAFT || task.stage === definition.stages[0]!.id) return []
  const ahead = new Set(definition.actions.filter((action) => action.if).flatMap((action) => action.from))
  for (let grew = true; grew; ) {
    grew = false
    for (const action of definition.actions) {
      if (!ahead.has(action.to)) continue
      for (const stage of action.from) if (!ahead.has(stage)) ahead.add(stage), (grew = true)
    }
  }
  if (ahead.has(task.stage)) return []
  return [...new Set(definition.actions.flatMap((action) => (action.if ? [action.if.field] : [])))]
}

function checkVersion(task: Task, version: unknown): void {
  if (version !== task.version) throw new BoxProblem('the task changed since you opened it; reload it', 409)
}

function bump(task: Task, changes: Record<string, unknown>): Task {
  const keys = Object.keys(changes)
  const result = store()
    .prepare(`UPDATE tasks SET ${keys.map((key) => `${key} = ?, `).join('')}version = version + 1, updated_at = ? WHERE thread_id = ? AND version = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), Date.now(), task.thread_id, task.version)
  if (result.changes !== 1) throw new BoxProblem('the task changed since you opened it; reload it', 409)
  store().prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(Date.now(), task.thread_id)
  return findTask(task.thread_id)!
}

/** What Ebox itself files on a task, whatever its stage; fields the desk no longer has are left out. */
export function fileFields(task: Task, fields: Task['fields']): Task {
  const has = new Set(boxOf(task.space_id).definition.fields.map((field) => field.id))
  return bump(task, { fields: JSON.stringify({ ...task.fields, ...Object.fromEntries(Object.entries(fields).filter(([id]) => has.has(id))) }) })
}

/** The tasks whose fields hold one of these files, and whether a person has taken a step on each. */
export function tasksHolding(fileIds: string[]): { task: Task; decided: boolean }[] {
  return fileIds.flatMap((id) =>
    (
      store()
        .prepare(`SELECT ${COLUMNS} FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE th.deleted = 0 AND instr(t.fields, ?) > 0`)
        .all(JSON.stringify(id)) as Record<string, unknown>[]
    ).map((row) => {
      const task = toTask(row)
      const { definition } = boxOf(task.space_id)
      const steps = definition.actions.filter((action) => action.id !== 'submit').map((action) => action.id)
      const taken = store().prepare(`SELECT action FROM task_events WHERE thread_id = ? AND via = 'user'`).all(task.thread_id) as { action: string }[]
      return { task, decided: taken.some((event) => steps.includes(event.action)) }
    })
  )
}

/** Takes a withdrawn file out of a task's fields and its pending suggestion, or only notes that it is void. */
export function clearFile(task: Task, fileIds: string[], name: string, actor: { id: number; name: string }, voided: boolean): Task {
  const holds = (value: unknown) => typeof value === 'object' && value !== null && 'file' in value && fileIds.includes(String(value.file))
  const suggested = Object.values(task.suggestion?.fields ?? {}).some(holds)
  const next = bump(task, {
    ...(voided ? {} : { fields: JSON.stringify(Object.fromEntries(Object.entries(task.fields).filter(([, value]) => !holds(value)))) }),
    ...(suggested ? { suggestion: null } : {}),
  })
  record(next, { ...actor, via: 'user' }, voided ? 'void_file' : 'withdraw_file', name)
  return next
}

/** A person moves a task through one of the Box's actions. */
export function act(user: GatewayUser, space: Space, task: Task, actionId: string, version: unknown, note: unknown): Task {
  checkVersion(task, version)
  const definition = boxOf(space.id).definition
  const action = definition.actions.find((item) => item.id === actionId)
  if (!action) throw new BoxProblem('unknown action')
  const allowed = allowedActions(user, space, task, definition).find((item) => item.id === actionId)
  if (!allowed) throw new BoxProblem('you cannot take this action on this task now', 403)
  const text = typeof note === 'string' ? note.trim().slice(0, 4000) : ''
  if (action.note && !text) throw new BoxProblem('this action needs a note')
  const missing = missingFor(definition, task, action)
  if (missing.length > 0) throw new BoxProblem(`fill in first: ${missing.join(', ')}`, 409)
  const next = bump(task, { stage: action.to, suggestion: null, reminded: null, stage_at: Date.now(), sla_level: null })
  const named = (stage: string) => definition.stages.find((item) => item.id === stage)?.label ?? stage
  record(next, { id: user.id, name: user.username, via: 'user' }, action.id, [`${named(task.stage)} → ${named(action.to)}`, allowed.for ? `for ${allowed.for}` : '', text].filter(Boolean).join(' · '))
  if (action.then) followUp(next, space, action.then, { id: user.id, name: user.username })
  return next
}

/** The Space a follow-up goes to: the named one in the same team, or the newest whose Box came from the template. */
export function followUpSpace(from: Pick<Space, 'id' | 'workspace_id'>, then: NonNullable<BoxAction['then']>): Space | undefined {
  const spaces = store()
    .prepare('SELECT id, workspace_id, name, goal, visibility, created_by, created_at, updated_at FROM spaces WHERE workspace_id = ? AND archived = 0 ORDER BY created_at DESC')
    .all(from.workspace_id) as Space[]
  if (then.space) return spaces.find((space) => space.id === then.space)
  return spaces.find((space) => space.id !== from.id && boxOf(space.id).definition.template === then.template)
}

/**
 * Drafts the task an action hands on to another Space, such as onboarding after a hire. Fields with
 * the same id and type carry over, a due_from rule sets its due date, and both histories link the two.
 * Nothing happens when the team has no such Space; the history says so.
 */
function followUp(task: Task, space: Space, then: NonNullable<BoxAction['then']>, actor: { id: number; name: string }): Task | undefined {
  const target = followUpSpace(space, then)
  if (!target) {
    record(task, { id: 0, name: 'Ebox', via: 'system' }, 'follow_up_missing', then.template ?? then.space ?? '')
    return undefined
  }
  const source = boxOf(space.id).definition
  const definition = boxOf(target.id).definition
  const fields: Task['fields'] = {}
  for (const field of definition.fields) {
    const from = source.fields.find((item) => item.id === field.id && item.type === field.type)
    const value = task.fields[field.id]
    if (from && value !== undefined && (field.type !== 'select' || field.options?.includes(String(value)))) fields[field.id] = value
  }
  // The task is about someone, such as a hired candidate: the draft is named after them, and their
  // record carries over as a draft record in the target Space, whose people confirm and complete it.
  const about = task.record_id ? findRecord(space.id, task.record_id) : undefined
  const thread = createThread(actor.id, about?.title || task.title, findThread(task.thread_id)?.model || DEFAULT_MODEL, target.id)
  const due = derivedDue(definition, fields) ?? null
  const child = insertTask(thread, target, DRAFT, actor, parseDue(due))
  let next = child
  const changes: Record<string, unknown> = {}
  if (Object.keys(fields).length > 0) changes.fields = JSON.stringify(fields)
  if (about && definition.records && source.records) {
    const kind = definition.records
    const values = Object.fromEntries(
      kind.fields.flatMap((field) => {
        const from = source.records!.fields.find((item) => item.id === field.id && item.type === field.type)
        const value = about.values[field.id] ?? proposedValues(about)[field.id] ?? task.fields[field.id]
        return from && value !== undefined ? [[field.id, value]] : []
      })
    )
    if (Object.keys(values).length > 0) {
      const made = createRecord(target, { id: actor.id, name: actor.name, via: 'agent', private: true }, values, { id: null, name: `${space.name} #${task.number}` })
      changes.record_id = (made.record ?? made.duplicate).id
    }
  }
  if (Object.keys(changes).length > 0) next = bump(child, changes)
  record(next, { ...actor, via: 'user' }, 'follow_up_from', `${space.name} #${task.number}`)
  record(task, { ...actor, via: 'user' }, 'follow_up', `${target.name} #${next.number}`)
  return next
}

export type TaskChange = { assignee?: { id: number; name: string } | null; due_date?: string | null; fields?: Record<string, unknown>; title?: string }

/** A due date as YYYY-MM-DD, kept as the end of that day in Vietnam time. */
export function parseDue(value: unknown): number | null {
  if (value === null || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BoxProblem('a due date is YYYY-MM-DD')
  const year = Number(value.slice(0, 4))
  // A year typed digit by digit (0002, 0020) is never a real date.
  if (year < 2000 || year > 2100) throw new BoxProblem('a date must be between 2000 and 2100')
  const time = Date.parse(`${value}T23:59:59+07:00`)
  if (Number.isNaN(time)) throw new BoxProblem('a due date is YYYY-MM-DD')
  return time
}

export function dueDate(time: number | null): string | null {
  return time === null ? null : new Date(time + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/**
 * A number as people type it. Amounts decide approvals, so "4.028.400" and
 * "4,028,400" are four million (thousands separators, as in Vietnamese and
 * English), "1,5" and "1.5" are one and a half, and anything unclear is
 * refused rather than guessed. Currency marks and spaces are ignored.
 */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  let text = raw.replace(/[\s\u00a0]|₫|đ|vnd|usd|\$/gi, '')
  if (!/^-?[\d.,]+$/.test(text) || !/\d/.test(text)) return null
  if (/^-?\d{1,3}(\.\d{3})+$/.test(text) || /^-?\d{1,3}(,\d{3})+$/.test(text)) {
    text = text.replace(/[.,]/g, '')
  } else if (text.includes('.') && text.includes(',')) {
    const decimal = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ','
    const grouping = decimal === '.' ? ',' : '.'
    const [whole, fraction, ...rest] = text.split(decimal)
    if (rest.length > 0 || !/^-?\d{1,3}([.,]\d{3})*$/.test(whole!) || whole!.includes(decimal)) return null
    text = `${whole!.split(grouping).join('')}.${fraction}`
  } else {
    const separators = text.match(/[.,]/g) ?? []
    if (separators.length > 1) return null
    text = text.replace(',', '.')
  }
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

/** Whether a field holds something: "not applicable" counts, "unknown" and empty do not. */
export function filled(value: FieldValue | undefined): boolean {
  if (value === undefined || value === '') return false
  if (typeof value === 'object' && 'missing' in value) return value.missing === 'na'
  return true
}

/** The labels of the fields `action` still needs on `task`. */
export function missingFor(definition: BoxDefinition, task: Pick<Task, 'fields'>, action: BoxAction): string[] {
  return (action.requires ?? [])
    .filter((id) => !filled(task.fields[id]))
    .map((id) => definition.fields.find((field) => field.id === id)?.label ?? id)
}

/** Follow up only on evidence shared by every applicable forward path. */
export function blockedBy(definition: BoxDefinition, task: Task): string[] {
  return evidenceFor(definition, task).filter((id) => !filled(task.fields[id]))
}

/** The fields every applicable way forward from the task's stage needs, filled or not. */
export function evidenceFor(definition: BoxDefinition, task: Task): string[] {
  const paths = definition.actions.filter((action) => action.from.includes(task.stage) && action.requires?.length &&
    (!action.if || !filled(task.fields[action.if.field]) || meets(task, action.if)))
  return paths[0]?.requires?.filter((id) => paths.every((action) => action.requires!.includes(id))) ?? []
}

/**
 * One field value as people or the agent give it: a number as typed, a date, one of a select's options,
 * a team member { id, name }, a Space file { file, name }, or { missing: "unknown" | "na" }.
 */
export function readValue(field: BoxField, raw: unknown): FieldValue {
  if (raw && typeof raw === 'object' && 'missing' in raw) {
    const missing = (raw as Missing).missing
    if (missing !== 'unknown' && missing !== 'na') throw new BoxProblem('missing is unknown or na')
    return { missing }
  }
  if (field.type === 'number') {
    const number = parseAmount(raw)
    if (number === null) throw new BoxProblem('Enter a number, such as 4.028.400')
    return number
  }
  if (field.type === 'date') {
    // A field date can be long past, such as a date of birth; only a due date must be recent.
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new BoxProblem('a date is YYYY-MM-DD')
    const year = Number(raw.slice(0, 4))
    if (year < 1900 || year > 2100 || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) || new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) !== raw) {
      throw new BoxProblem('a date must be a real day between 1900 and 2100')
    }
    return raw
  }
  if (field.type === 'select') {
    const text = String(raw).trim()
    if (!field.options?.includes(text)) throw new BoxProblem(`${field.label} is one of: ${field.options?.join(', ')}`)
    return text
  }
  if (field.type === 'person') {
    const person = raw as Partial<PersonValue> | null
    if (!person || typeof person !== 'object' || !Number.isInteger(person.id)) throw new BoxProblem(`${field.label} is a team member`)
    return { id: person.id!, name: String(person.name ?? person.id).slice(0, 80) }
  }
  if (field.type === 'file') {
    const file = raw as Partial<FileValue> | null
    if (!file || typeof file !== 'object' || typeof file.file !== 'string' || !file.file) throw new BoxProblem(`${field.label} is a file in the Space folder`)
    return { file: file.file.slice(0, 64), name: String(file.name ?? file.file).slice(0, 200) }
  }
  return String(raw).slice(0, 500)
}

function readFields(definition: BoxDefinition, input: Record<string, unknown>, current: Task['fields']): Task['fields'] {
  const result = { ...current }
  for (const [key, raw] of Object.entries(input)) {
    const field = definition.fields.find((item) => item.id === key)
    if (!field) throw new BoxProblem(`unknown field ${key}`)
    if (raw === null || raw === '') delete result[key]
    else result[key] = readValue(field, raw)
  }
  return result
}

/** A field value in words, for history and the agent. */
export function valueText(value: FieldValue | undefined): string {
  if (value === undefined) return '—'
  if (typeof value !== 'object') return String(value)
  if ('missing' in value) return value.missing === 'na' ? 'n/a' : 'unknown'
  return value.name
}

/** A person edits a task's assignee, due date, or fields. Only managers assign others; anyone may take an unassigned task. */
export function editTask(user: GatewayUser, space: Space, task: Task, change: TaskChange, version: unknown): Task {
  checkVersion(task, version)
  const role = spaceRole(user, space)
  if (!role || role === 'viewer') throw new BoxProblem('you can only view this space', 403)
  const changes: Record<string, unknown> = {}
  const said: string[] = []
  if (change.assignee !== undefined) {
    // Whoever takes a request may decide it, so one that is kept from its own people is only ever given out.
    const guarded = boxOf(space.id).definition.actions.some((action) => action.not_own)
    const claiming = change.assignee?.id === user.id && task.assignee_id === null && !guarded
    if (role !== 'manager' && !claiming) throw new BoxProblem('only the space’s managers assign tasks', 403)
    changes.assignee_id = change.assignee?.id ?? null
    changes.assignee_name = change.assignee?.name ?? null
    said.push(`assignee: ${change.assignee?.name ?? '—'}`)
  }
  if (!canEditTask(user, space, task) && (change.due_date !== undefined || change.fields !== undefined || change.title !== undefined)) {
    throw new BoxProblem('only the requester, the assignee, or a manager edits this task', 403)
  }
  if (change.due_date !== undefined) {
    changes.due_at = parseDue(change.due_date)
    changes.reminded = null
    said.push(`due: ${change.due_date ?? '—'}`)
  }
  if (change.fields !== undefined) {
    // What was approved stays what is paid.
    const locked = lockedFields(boxOf(space.id).definition, task).filter((id) => id in change.fields!)
    if (locked.length > 0) throw new BoxProblem(`${locked.join(', ')} is locked once approved; reject the task and submit again to change it`, 409)
    changes.fields = JSON.stringify(readFields(boxOf(space.id).definition, change.fields, task.fields))
    const next = readFields(boxOf(space.id).definition, change.fields, task.fields)
    said.push(Object.keys(change.fields).map((key) => `${key}: ${valueText(next[key])}`).join(', '))
  }
  if (change.title !== undefined) {
    const title = change.title.trim().slice(0, 200)
    if (!title) throw new BoxProblem('the title is empty')
    store().prepare('UPDATE threads SET title = ? WHERE id = ?').run(title, task.thread_id)
    said.push(`title: ${title}`)
  }
  if (Object.keys(changes).length === 0 && change.title === undefined) throw new BoxProblem('nothing to change')
  const definition = boxOf(space.id).definition
  // A due date that follows a date field moves with it, unless the same edit set the due date itself.
  if (change.fields !== undefined && change.due_date === undefined && definition.due_from && definition.due_from.field in change.fields) {
    const fields = JSON.parse(String(changes.fields)) as Task['fields']
    const due = derivedDue(definition, fields)
    if (due !== undefined && due !== dueDate(task.due_at)) {
      changes.due_at = parseDue(due)
      changes.reminded = null
      said.push(`due: ${due ?? '—'} (${definition.fields.find((field) => field.id === definition.due_from!.field)?.label} ${definition.due_from.days >= 0 ? '+' : ''}${definition.due_from.days}d)`)
    }
  }
  let next = Object.keys(changes).length > 0 ? bump(task, changes) : findTask(task.thread_id)!
  record(next, { id: user.id, name: user.username, via: 'user' }, 'edit', said.join(' · '))
  if (change.fields !== undefined) next = flagDuplicate(next, definition)
  return next
}

/** The due date a `due_from` rule gives: the date field plus its days; null when the field is empty, undefined without a rule. */
export function derivedDue(definition: BoxDefinition, fields: Task['fields']): string | null | undefined {
  const rule = definition.due_from
  if (!rule) return undefined
  const value = fields[rule.field]
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return new Date(Date.parse(`${value}T00:00:00Z`) + rule.days * DAY).toISOString().slice(0, 10)
}

const sameValue = (a: FieldValue | undefined, b: FieldValue | undefined): boolean => {
  if (a === undefined || b === undefined) return false
  if (typeof a === 'object' && 'missing' in a) return false
  if (typeof a === 'string' && typeof b === 'string') return a.trim().toLowerCase() === b.trim().toLowerCase()
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Another open task in the Space that `task` may repeat by the Box's dedupe fields. */
export function duplicateOf(task: Task, definition: BoxDefinition): Task | undefined {
  const keys = definition.dedupe
  if (!keys || keys.length === 0) return undefined
  if (keys.some((key) => key !== 'requester' && !filled(task.fields[key]))) return undefined
  return spaceTasks(task.space_id).find(
    (other) =>
      other.thread_id !== task.thread_id &&
      other.stage !== DRAFT &&
      !isFinal(definition, other.stage) &&
      other.duplicate_of !== task.thread_id &&
      keys.every((key) => (key === 'requester' ? other.requester_id === task.requester_id : sameValue(other.fields[key], task.fields[key])))
  )
}

/** Flags `task` when it may repeat an open one, or clears a flag that no longer holds. A dismissed flag stays dismissed. */
function flagDuplicate(task: Task, definition: BoxDefinition): Task {
  if (task.duplicate_of === '') return task
  const other = duplicateOf(task, definition)
  const id = other?.thread_id ?? null
  if (id === task.duplicate_of) return task
  store().prepare('UPDATE tasks SET duplicate_of = ? WHERE thread_id = ?').run(id, task.thread_id)
  if (other) record(task, { id: 0, name: 'Ebox', via: 'system' }, 'duplicate', `#${other.number}`)
  return findTask(task.thread_id)!
}

/**
 * A person settles a duplicate flag: merging closes this task in the Box's last final stage
 * (cancelled or rejected) and points both histories at each other; keeping it clears the flag for good.
 */
export function settleDuplicate(user: GatewayUser, space: Space, task: Task, merge: boolean, version: unknown): Task {
  checkVersion(task, version)
  if (!task.duplicate_of) throw new BoxProblem('this task is not flagged as a duplicate', 409)
  if (!canEditTask(user, space, task)) throw new BoxProblem('only the requester, the assignee, or a manager decides this', 403)
  const other = findTask(task.duplicate_of)
  const actor = { id: user.id, name: user.username, via: 'user' as const }
  if (!merge || !other) {
    const next = bump(task, { duplicate_of: '' })
    record(next, actor, 'not_duplicate', other ? `#${other.number}` : '')
    return next
  }
  const definition = boxOf(space.id).definition
  const closed = definition.stages.filter((stage) => stage.final).at(-1)!
  const next = bump(task, { stage: closed.id, stage_at: Date.now(), duplicate_of: other.thread_id, suggestion: null })
  record(next, actor, 'merged', `#${other.number}`)
  record(other, actor, 'merged_in', `#${task.number}`)
  return next
}

// ---------------------------------------------------------------------------
// Stage time limits

export type SlaNotice = { userIds: number[]; task: Task; days: number; level: 1 | 2 }

/**
 * A task that has stayed in a stage longer than its sla_days working days tells its assignee
 * (or requester); after twice the limit it also tells the Space's managers. Each level is sent once
 * per stage, and the history records it.
 */
export function slaNotices(now: number, managersOf: (spaceId: string) => number[]): SlaNotice[] {
  const rows = store()
    .prepare(`SELECT ${COLUMNS}, t.workspace_id, t.sla_level FROM tasks t JOIN threads th ON th.id = t.thread_id
      WHERE th.deleted = 0 AND t.stage != ? AND t.stage_at IS NOT NULL`)
    .all(DRAFT) as (Record<string, unknown> & { workspace_id: number; sla_level: number | null })[]
  const result: SlaNotice[] = []
  const calendars = new Map<number, ReturnType<typeof workCalendar>>()
  for (const row of rows) {
    const task = toTask(row)
    const stage = boxOf(task.space_id).definition.stages.find((item) => item.id === task.stage)
    if (!stage?.sla_days || stage.final) continue
    if (!calendars.has(row.workspace_id)) calendars.set(row.workspace_id, workCalendar(row.workspace_id))
    const days = workdaysBetween(calendars.get(row.workspace_id)!, task.stage_at!, now)
    const level = days >= stage.sla_days * 2 ? 2 : days >= stage.sla_days ? 1 : 0
    if (level === 0 || (row.sla_level ?? 0) >= level) continue
    store().prepare('UPDATE tasks SET sla_level = ? WHERE thread_id = ?').run(level, task.thread_id)
    const owner = task.assignee_id ?? task.requester_id
    record(task, { id: 0, name: 'Ebox', via: 'system' }, level === 2 ? 'escalated' : 'sla', `${stage.label} · ${days}/${stage.sla_days}`)
    result.push({ task, days, level, userIds: level === 2 ? [...new Set([owner, ...managersOf(task.space_id)])] : [owner] })
  }
  return result
}

/** When a task's stage time limit runs out, as a Vietnam date, or null without a limit. */
export function slaDue(task: Task, definition: BoxDefinition, workspaceId: number): string | null {
  const stage = definition.stages.find((item) => item.id === task.stage)
  if (!stage?.sla_days || stage.final || !task.stage_at || task.stage === DRAFT) return null
  return addWorkdays(workCalendar(workspaceId), task.stage_at, stage.sla_days)
}

/** Handover moves a task to its successor once they accept it; the history keeps the note they took it with. */
export function reassign(task: Task, to: { id: number; name: string }, actor: { id: number; name: string }, note: string): Task {
  const next = bump(task, { assignee_id: to.id, assignee_name: to.name, reminded: null })
  record(next, { ...actor, via: 'user' }, 'handover', [`${task.assignee_name ?? '—'} → ${to.name}`, note].filter(Boolean).join(' · '))
  return next
}

// ---------------------------------------------------------------------------
// The agent's side: suggestions and drafts only

/**
 * The agent proposes a change to a task. Nothing changes until a person
 * accepts it, and accepting runs with that person's permissions.
 */
export function suggest(task: Task, agentFor: { id: number; name: string }, input: Omit<Suggestion, 'at'>): Task {
  const definition = boxOf(task.space_id).definition
  if (input.action && !definition.actions.some((action) => action.id === input.action)) throw new BoxProblem(`unknown action ${input.action}`)
  if (input.due_date !== undefined) parseDue(input.due_date)
  if (input.fields) readFields(definition, input.fields, {})
  const reason = input.reason.trim().slice(0, 1000)
  if (!reason) throw new BoxProblem('give the reason for the suggestion')
  const suggestion: Suggestion = { ...input, reason, at: Date.now() }
  store().prepare('UPDATE tasks SET suggestion = ?, updated_at = ? WHERE thread_id = ?').run(JSON.stringify(suggestion), Date.now(), task.thread_id)
  const next = findTask(task.thread_id)!
  record(next, { ...agentFor, via: 'agent' }, 'suggest', reason)
  return next
}

/**
 * A person accepts the agent's suggestion: each part applies only if they could make it themselves.
 * A requester may fill in their own request but not move it on, so when the action is not theirs
 * the changes apply and the action stays suggested for someone who may take it.
 */
export function acceptSuggestion(user: GatewayUser, space: Space, task: Task, version: unknown, note: unknown): Task {
  checkVersion(task, version)
  const suggestion = task.suggestion
  if (!suggestion) throw new BoxProblem('there is no suggestion to accept', 409)
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    let current = task
    const change: TaskChange = {}
    if (suggestion.due_date !== undefined) change.due_date = suggestion.due_date
    if (suggestion.fields) change.fields = suggestion.fields
    if (suggestion.assignee) change.assignee = suggestion.assignee
    const changed = Object.keys(change).length > 0
    if (changed) current = editTask(user, space, current, change, current.version)
    const action = suggestion.action
    if (action && changed && !allowedActions(user, space, current).some((item) => item.id === action)) {
      current = bump(current, { suggestion: JSON.stringify({ action, reason: suggestion.reason, at: suggestion.at }) })
    } else {
      if (action) current = act(user, space, current, action, current.version, note || suggestion.reason)
      current = bump(current, { suggestion: null })
    }
    database.exec('COMMIT')
    return current
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function dismissSuggestion(user: GatewayUser, space: Space, task: Task, version: unknown): Task {
  checkVersion(task, version)
  if (!canEditTask(user, space, task)) throw new BoxProblem('only the requester, the assignee, or a manager can dismiss it', 403)
  const next = bump(task, { suggestion: null })
  record(next, { id: user.id, name: user.username, via: 'user' }, 'dismiss', '')
  return next
}

/** The agent drafts a new task, such as a contract's expiry it found in a file; its requester confirms it. */
export function draftTask(thread: Thread, space: Space, requester: { id: number; name: string }, due: string | null, reason: string): Task {
  const task = insertTask(thread, space, DRAFT, requester, parseDue(due))
  record(task, { ...requester, via: 'agent' }, 'draft', reason.slice(0, 1000))
  return task
}

export function confirmDraft(user: GatewayUser, space: Space, task: Task, keep: boolean): Task {
  if (task.stage !== DRAFT) throw new BoxProblem('this task is not a draft', 409)
  const role = spaceRole(user, space)
  if (task.requester_id !== user.id && role !== 'manager') throw new BoxProblem('only its requester or a manager confirms a drafted task', 403)
  if (!keep) {
    store().prepare('UPDATE threads SET deleted = 1 WHERE id = ?').run(task.thread_id)
    record(task, { id: user.id, name: user.username, via: 'user' }, 'discard', '')
    return task
  }
  const next = bump(task, { stage: boxOf(space.id).definition.stages[0]!.id, stage_at: Date.now() })
  record(next, { id: user.id, name: user.username, via: 'user' }, 'confirm', '')
  return flagDuplicate(next, boxOf(space.id).definition)
}

export function spaceTasks(spaceId: string, limit = 500): Task[] {
  return (
    store()
      .prepare(`SELECT ${COLUMNS} FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.space_id = ? AND th.deleted = 0 ORDER BY t.updated_at DESC LIMIT ?`)
      .all(spaceId, limit) as Record<string, unknown>[]
  ).map(toTask)
}

// ---------------------------------------------------------------------------
// Reminders

export type Reminder = { userIds: number[]; task: Task; daysLeft: number }

/**
 * Due tasks remind their assignee (or requester) at each of the Box's
 * remind_days before the due date, once each; an overdue task also reminds
 * the Space's managers, once. Returns what to send so the caller pushes.
 */
export function dueReminders(now: number, managersOf: (spaceId: string) => number[]): Reminder[] {
  const rows = store()
    .prepare(`SELECT ${COLUMNS}, t.reminded FROM tasks t JOIN threads th ON th.id = t.thread_id
      WHERE th.deleted = 0 AND t.due_at IS NOT NULL AND t.stage != ? AND t.due_at < ?`)
    .all(DRAFT, now + 91 * DAY) as (Record<string, unknown> & { reminded: number | null })[]
  const result: Reminder[] = []
  for (const row of rows) {
    const task = toTask(row)
    const definition = boxOf(task.space_id).definition
    if (isFinal(definition, task.stage)) continue
    const daysLeft = Math.max(0, Math.floor((task.due_at! - now) / DAY))
    // -1 marks the overdue reminder, which is sent after every earlier one.
    const level = task.due_at! < now ? -1 : definition.remind_days.filter((day) => daysLeft <= day).at(-1)
    if (level === undefined) continue
    if (row.reminded !== null && row.reminded <= level) continue
    store().prepare('UPDATE tasks SET reminded = ? WHERE thread_id = ?').run(level, task.thread_id)
    const owner = task.assignee_id ?? task.requester_id
    const userIds = level === -1 ? [...new Set([owner, ...managersOf(task.space_id)])] : [owner]
    record(task, { id: 0, name: 'Ebox', via: 'system' }, level === -1 ? 'overdue' : 'reminder', dueDate(task.due_at) ?? '')
    result.push({ userIds, task, daysLeft })
  }
  return result
}

// ---------------------------------------------------------------------------
// Knowledge: how a finished matter was handled, approved into the Space folder

export type KnowledgeDraft = { id: string; thread_id: string; name: string; content: string; reason: string; author_name: string; created_at: number }

export function proposeKnowledge(spaceId: string, threadId: string, author: string, name: string, content: string, reason: string): KnowledgeDraft {
  const file = name.trim().replace(/[\\/]/g, '-').slice(0, 100)
  if (!file) throw new BoxProblem('name is empty')
  const body = content.trim()
  if (!body || body.length > 20_000) throw new BoxProblem('content must be 1 to 20000 characters')
  const pending = store().prepare(`SELECT COUNT(*) AS n FROM knowledge_drafts WHERE space_id = ? AND state = 'pending'`).get(spaceId) as { n: number }
  if (pending.n >= 20) throw new BoxProblem('20 notes already wait for approval in this Space')
  const draft: KnowledgeDraft = {
    id: crypto.randomUUID(),
    thread_id: threadId,
    name: /\.(md|txt)$/i.test(file) ? file : `${file}.md`,
    content: body,
    reason: reason.trim().slice(0, 1000),
    author_name: author,
    created_at: Date.now(),
  }
  store()
    .prepare('INSERT INTO knowledge_drafts (id, space_id, thread_id, name, content, reason, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(draft.id, spaceId, threadId, draft.name, draft.content, draft.reason, author, draft.created_at)
  return draft
}

export function pendingKnowledge(spaceId: string): KnowledgeDraft[] {
  return store()
    .prepare(`SELECT id, thread_id, name, content, reason, author_name, created_at FROM knowledge_drafts WHERE space_id = ? AND state = 'pending' ORDER BY created_at`)
    .all(spaceId) as KnowledgeDraft[]
}

/**
 * A manager settles a pending note. An approved note is saved by `save` (as a
 * Space file) before it stops pending, so a failed save leaves it to retry.
 */
export async function decideKnowledge<T>(
  user: GatewayUser,
  space: Space,
  id: string,
  approve: boolean,
  save: (draft: KnowledgeDraft) => Promise<T>
): Promise<T | null> {
  if (spaceRole(user, space) !== 'manager') throw new BoxProblem('only the space’s managers approve knowledge', 403)
  const draft = pendingKnowledge(space.id).find((item) => item.id === id)
  if (!draft) throw new BoxProblem('this note is no longer pending', 409)
  const saved = approve ? await save(draft) : null
  store().prepare('UPDATE knowledge_drafts SET state = ? WHERE id = ?').run(approve ? 'approved' : 'discarded', id)
  return saved
}
