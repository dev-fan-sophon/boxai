import { sentAttachment, shareWithThread } from './attachments.ts'
import { act, allowedActions, boxOf, BoxProblem, boxRoles, editTask, evidenceFor, filled, findTask, parseDue, readValue, startTask, valueText } from './box.ts'
import type { BoxAction, BoxDefinition, BoxField, FieldValue, Task } from './box.ts'
import { DEFAULT_MODEL } from './catalog.ts'
import { knownTeam } from './gateway.ts'
import type { GatewayUser } from './gateway.ts'
import { assignLeaveApprover } from './leave.ts'
import { notifyUser } from './push.ts'
import { teamRoleHolders } from './roles.ts'
import { fileByPath, isKept, keepAttachment } from './space-files.ts'
import { canWrite, spaceManagers, submitsDirectly } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, db, deleteThread, participants } from './store.ts'
import type { Thread } from './store.ts'

/**
 * A desk conversation starts as a discussion: it has no task, so it has no number, no time limit, and no
 * place in the tracker. When the matter takes shape Ebox prepares a request, which people see as a card.
 * Submitting it, by the card or by saying so, makes the task. Everyday requests, such as leave, skip the
 * card on desks that submit directly. Submitting never approves anything.
 */

/** What a prepared request holds. A file field names an attachment of the conversation until it is submitted. */
export type Request = { title: string; fields: Task['fields']; due_date: string | null; note: string }

let ready = false
function store() {
  const database = db()
  if (!ready) {
    database.exec(`CREATE TABLE IF NOT EXISTS prepared_requests (
      thread_id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      request TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`)
    ready = true
  }
  return database
}

export function preparedRequest(threadId: string): Request | undefined {
  const row = store().prepare('SELECT request FROM prepared_requests WHERE thread_id = ?').get(threadId) as { request: string } | undefined
  if (!row) return undefined
  const request = JSON.parse(row.request) as Request
  // A file taken back since it was prepared is no longer part of it.
  const kept = Object.entries(request.fields).filter(([, value]) => typeof value !== 'object' || !('file' in value) || isKept(value.file))
  return { ...request, fields: Object.fromEntries(kept) }
}

export const dropRequest = (threadId: string): void => void store().prepare('DELETE FROM prepared_requests WHERE thread_id = ?').run(threadId)

/**
 * Fields as Ebox gives them: people by name, and files by their path in the folder or their name in the
 * conversation. A file sent only in the conversation is kept in the folder, where a field can hold it, as
 * part of the conversation `into`.
 */
export function resolveFields(definition: BoxDefinition, space: Space, from: string, speaker: { id: number; username: string }, input: Record<string, unknown>, hidden: Set<string>, into = from): Record<string, unknown> {
  const team = knownTeam(speaker.id)
  return Object.fromEntries(
    Object.entries(input).map(([id, value]) => {
      const type = definition.fields.find((field) => field.id === id)?.type
      if (type === 'file') {
        const given = typeof value === 'object' && value !== null ? (value as { file?: unknown; name?: unknown }) : { file: value }
        if ('missing' in given) return [id, value]
        const names = [given.name, given.file].filter((item): item is string => typeof item === 'string' && item !== '')
        const inFolder = names.map((name) => fileByPath(space.id, name)).find((file) => file && !hidden.has(file.path))
        const sent = inFolder ? undefined : names.map((name) => sentAttachment(from, speaker.id, name)).find(Boolean)
        if (sent) shareWithThread(into, [sent.id])
        const file = inFolder ?? (sent && keepAttachment({ group: 'default', ...speaker }, space, into, sent))
        if (!file) throw new BoxProblem(`No file at ${JSON.stringify(names[0] ?? '')}. Give the path list_files shows, such as "#12 quote.pdf", or the name of a file sent in this conversation.`)
        return [id, { file: file.id, name: file.path }]
      }
      if (typeof value !== 'string' || type !== 'person') return [id, value]
      const wanted = value.trim().toLowerCase()
      const matches = team.filter((member) => [member.username, member.display_name].some((name) => name && name.toLowerCase() === wanted))
      return [id, matches.length === 1 ? { id: matches[0]!.user_id, name: matches[0]!.display_name || matches[0]!.username } : { missing: 'unknown' }]
    })
  )
}

/** Keeps a request on the conversation for its people to look over; preparing again replaces it. */
export function prepareRequest(thread: Thread, space: Space, input: { title: string; fields: Record<string, unknown>; due_date?: string | null; note?: string }): Request {
  if (findTask(thread.id)) throw new BoxProblem('this conversation is already a task', 409)
  const { definition } = boxOf(space.id)
  const title = input.title.trim().slice(0, 200)
  if (!title) throw new BoxProblem('the title is empty')
  const fields: Task['fields'] = {}
  for (const [id, raw] of Object.entries(input.fields)) {
    const field = definition.fields.find((item) => item.id === id)
    if (!field) throw new BoxProblem(`unknown field ${id}; the desk's fields are ${definition.fields.map((item) => item.id).join(', ') || 'none'}`)
    if (raw !== null && raw !== '') fields[id] = readValue(field, raw)
  }
  parseDue(input.due_date ?? null)
  const request: Request = { title, fields, due_date: input.due_date ?? null, note: (input.note ?? '').trim().slice(0, 1000) }
  store()
    .prepare(
      'INSERT INTO prepared_requests (thread_id, space_id, request, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (thread_id) DO UPDATE SET request = excluded.request, updated_at = excluded.updated_at'
    )
    .run(thread.id, space.id, JSON.stringify(request), Date.now())
  return request
}

/** The desk's own step that sends a request for approval, when its first stage is for preparing it. */
const sendStep = (definition: BoxDefinition): BoxAction | undefined => definition.actions.find((action) => action.id === 'submit' && action.from.includes(definition.stages[0]!.id))

/** Where a request with these fields lands, and what its next step still needs. */
function landing(definition: BoxDefinition, fields: Task['fields']) {
  const first = definition.stages[0]!
  const send = sendStep(definition)
  const sends = send !== undefined && (send.requires ?? []).every((id) => filled(fields[id]))
  const stage = sends ? send.to : first.id
  const at = { stage, fields } as Task
  const needs = [...new Set([...(send && !sends ? (send.requires ?? []) : []), ...evidenceFor(definition, at)])].filter((id) => !filled(fields[id]))
  return { stage, needs, sends: sends ? send : undefined }
}

/** The people who can take the next step on a request with these fields, by name. */
function deciders(space: Space, definition: BoxDefinition, stage: string, fields: Task['fields'], requesterId: number, viewerId: number): { id: number; name: string }[] {
  const steps = definition.actions.filter((action) => {
    if (!action.from.includes(stage) || ['cancel', 'withdraw', 'reject', 'back'].includes(action.id)) return false
    if (!action.if) return true
    const { if: condition } = action
    const value = fields[condition.field]
    if ('values' in condition) return typeof value !== 'string' || (condition.op === 'in') === condition.values.includes(value)
    if (typeof value !== 'number') return true
    return { gt: value > condition.value, gte: value >= condition.value, lt: value < condition.value, lte: value <= condition.value }[condition.op]
  })
  const holders = [...boxRoles(space.id), ...teamRoleHolders(space.workspace_id)]
  const ids = new Set<number>()
  for (const who of new Set(steps.flatMap((action) => action.by))) {
    const role = who.startsWith('role:') ? who.slice(5) : undefined
    const people = role ? holders.filter((row) => row.role === role && row.user_id !== requesterId).map((row) => row.user_id) : []
    // With nobody in a role, the desk's managers stand in for it.
    for (const id of who === 'manager' || (role && people.length === 0) ? spaceManagers(space) : people) ids.add(id)
  }
  if (!definition.self_approve) ids.delete(requesterId)
  const names = new Map(knownTeam(viewerId).map((member) => [member.user_id, member.display_name || member.username]))
  return [...ids].flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []))
}

/** Whoever started a discussion or wrote in it submits it; a manager only reading along would become its requester. */
const takesPart = (thread: Thread, userId: number) => thread.user_id === userId || participants(thread.id).some((person) => person.user_id === userId)

/** The card: what would be submitted, what is missing, and who decides. */
export function requestView(user: GatewayUser, space: Space, thread: Thread) {
  const request = preparedRequest(thread.id)
  if (!request || findTask(thread.id)) return null
  const { definition } = boxOf(space.id)
  const { stage, needs } = landing(definition, request.fields)
  const label = (id: string) => definition.fields.find((field) => field.id === id)?.label ?? id
  return {
    ...request,
    values: definition.fields.filter((field) => request.fields[field.id] !== undefined).map((field) => ({ field, value: request.fields[field.id]! })) as { field: BoxField; value: FieldValue }[],
    missing: needs.map(label),
    stage: definition.stages.find((item) => item.id === stage)?.label ?? stage,
    deciders: deciders(space, definition, stage, request.fields, user.id, user.id).map((person) => person.name),
    can_submit: takesPart(thread, user.id) && canWrite(user, space),
    translations: definition.translations,
  }
}

/**
 * Makes the task a request describes, for the person who submits it. Everything is checked with their own
 * rights, and a desk whose first stage is for preparing sends it on when it is complete.
 */
export function submitRequest(user: GatewayUser, space: Space, thread: Thread): Task {
  if (!canWrite(user, space)) throw new BoxProblem('you can only view this space', 403)
  if (findTask(thread.id)) throw new BoxProblem('this conversation is already submitted', 409)
  if (!takesPart(thread, user.id)) throw new BoxProblem('only the people in this conversation can submit it', 403)
  const request = preparedRequest(thread.id)
  if (!request) throw new BoxProblem('nothing is prepared to submit yet', 409)
  const { definition } = boxOf(space.id)
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  let task: Task
  try {
    addParticipant(thread.id, user.id, user.username)
    task = startTask(thread, space, { id: user.id, name: user.username }, request.due_date, request.note)
    task = editTask(user, space, task, { title: request.title, ...(Object.keys(request.fields).length > 0 ? { fields: request.fields } : {}) }, task.version)
    if (definition.template === 'leave') task = assignLeaveApprover(user, space, task)
    const { sends } = landing(definition, task.fields)
    if (sends && allowedActions(user, space, task).some((action) => action.id === sends.id)) task = act(user, space, task, sends.id, task.version, request.note)
    dropRequest(thread.id)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  tellDeciders(user, space, task)
  return task
}

/** A push to whoever can take a submitted request's next step. */
function tellDeciders(user: GatewayUser, space: Space, task: Task): void {
  const { definition } = boxOf(space.id)
  const people = task.assignee_id ? [task.assignee_id] : deciders(space, definition, task.stage, task.fields, task.requester_id, user.id).map((person) => person.id)
  const summary = definition.fields.flatMap((field) => (['number', 'date', 'select'].includes(field.type) && filled(task.fields[field.id]) ? [valueText(task.fields[field.id])] : [])).slice(0, 3).join(' · ')
  for (const id of people) {
    if (id !== user.id) void notifyUser(id, { title: `#${task.number} ${task.title}`, body: `${user.username}${summary ? ` · ${summary}` : ''}`, url: `/ebox/t/${task.thread_id}`, tag: `${task.thread_id}-box` }, 'box')
  }
}

export type Filed = { thread: Thread; task: Task | null; missing: string[] }

/**
 * An everyday request someone made in one sentence, wherever they said it. In a discussion on its own desk
 * it becomes that conversation's; anywhere else it gets a conversation of its own on the desk. It is
 * submitted at once when it is complete and the desk submits directly, else it waits as a card.
 */
export function fileRequest(user: GatewayUser, desk: Space, from: Thread | undefined, input: { title: string; fields: Record<string, unknown>; note?: string }): Filed {
  if (!canWrite(user, desk)) throw new BoxProblem('you can only view this space', 403)
  const { definition } = boxOf(desk.id)
  const here = from?.space_id === desk.id && !findTask(from.id)
  const thread = here ? from : createThread(user.id, input.title.slice(0, 200), from?.model ?? DEFAULT_MODEL, desk.id)
  try {
    addParticipant(thread.id, user.id, user.username)
    const fields = resolveFields(definition, desk, from?.id ?? thread.id, user, input.fields, new Set(), thread.id)
    const { needs } = landing(definition, prepareRequest(thread, desk, { ...input, fields }).fields)
    const missing = needs.map((id) => definition.fields.find((field) => field.id === id)?.label ?? id)
    const task = missing.length === 0 && submitsDirectly(desk.id, definition.template) ? submitRequest(user, desk, thread) : null
    return { thread, task, missing }
  } catch (error) {
    if (!here) deleteThread(thread.id)
    throw error
  }
}
