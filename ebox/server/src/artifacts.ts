import { ArtifactProblem, bindDecision, decisionFor, takeDecision } from './artifact-decisions.ts'
import type { Decision } from './artifact-decisions.ts'
import type { GatewayUser } from './gateway.ts'
import { db } from './store.ts'

export { ArtifactProblem }

/**
 * Artifacts: versioned, restricted-HTML documents an agent publishes into a
 * conversation, shown as cards in the feed. A decision artifact can carry
 * controls (choices, text, ranges) the user answers; the answer goes back to
 * the agent as their next message. Ported from origin-agent's design.
 *
 * The HTML is only ever rendered through the web app's sanitizer, which
 * enforces the same vocabulary the tool description teaches the model.
 */

export type ArtifactKind = 'report' | 'decision' | 'plan'
export type ArtifactState = 'open' | 'answered' | 'closed'

export type ArtifactComment = { anchor: string; quote: string; text: string }

export type ArtifactResponse = {
  version: number
  values: Record<string, string | string[] | number>
  comments: ArtifactComment[]
  action?: string
  boxAction?: string
  boxNote?: string
  summary: string
  /** Who answered: in a Space anyone in the task may, so readers need the name. */
  by?: { id: number; name: string }
  at: number
}

export type ArtifactRecord = {
  thread_id: string
  name: string
  version: number
  kind: ArtifactKind
  title: string
  wait: boolean
  state: ArtifactState
  decision?: Decision
  response: ArtifactResponse | null
  created_at: number
  updated_at: number
}

export const ARTIFACT_KINDS: readonly ArtifactKind[] = ['report', 'decision', 'plan']
export const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/
export const MAX_HTML_BYTES = 256 * 1024
export const MAX_RESPONSE_BYTES = 32 * 1024
const MAX_PER_THREAD = 200
const MAX_EDITS = 64
/** Earlier versions kept besides the newest. */
const KEPT_VERSIONS = 20

type Row = Omit<ArtifactRecord, 'wait' | 'response' | 'decision'> & { wait: number; response: string | null; decision: string | null; html: string }

let ready = false
function table() {
  const database = db()
  if (!ready) {
    const columns = database.prepare('PRAGMA table_info(artifacts)').all() as { name: string }[]
    if (!columns.some((column) => column.name === 'decision')) database.exec('ALTER TABLE artifacts ADD COLUMN decision TEXT')
    ready = true
  }
  return database
}

function toRecord(row: Row): ArtifactRecord {
  return {
    thread_id: row.thread_id,
    name: row.name,
    version: row.version,
    kind: row.kind,
    title: row.title,
    wait: row.wait === 1,
    state: row.state,
    decision: row.decision ? JSON.parse(row.decision) as Decision : undefined,
    response: row.response ? (JSON.parse(row.response) as ArtifactResponse) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

const COLUMNS = 'thread_id, name, version, kind, title, html, wait, state, response, created_at, updated_at, decision'

/** The newest version of every artifact in the thread, waiting ones first, then newest. */
export function listArtifacts(threadId: string): ArtifactRecord[] {
  const rows = table()
    .prepare(
      `SELECT ${COLUMNS} FROM artifacts a WHERE thread_id = ? AND version = (SELECT MAX(version) FROM artifacts b WHERE b.thread_id = a.thread_id AND b.name = a.name) ORDER BY (state = 'open' AND wait = 1) DESC, updated_at DESC`
    )
    .all(threadId) as Row[]
  return rows.map(toRecord)
}

/** Every version's record, for showing an older card's state. */
export function artifactVersions(threadId: string, name: string): ArtifactRecord[] {
  const rows = table()
    .prepare(`SELECT ${COLUMNS} FROM artifacts WHERE thread_id = ? AND name = ? ORDER BY version`)
    .all(threadId, name) as Row[]
  return rows.map(toRecord)
}

export function readArtifact(
  threadId: string,
  name: string,
  version?: number,
  viewer?: GatewayUser
): { record: ArtifactRecord; html: string } | undefined {
  const row = (
    version
      ? table().prepare(`SELECT ${COLUMNS} FROM artifacts WHERE thread_id = ? AND name = ? AND version = ?`).get(threadId, name, version)
      : table()
          .prepare(`SELECT ${COLUMNS} FROM artifacts WHERE thread_id = ? AND name = ? ORDER BY version DESC LIMIT 1`)
          .get(threadId, name)
  ) as Row | undefined
  if (!row) return undefined
  const record = toRecord(row)
  if (viewer && record.decision && record.state === 'open') record.decision = decisionFor(threadId, record.decision, viewer)
  return { record, html: row.html }
}

export function waitingArtifacts(threadId: string): ArtifactRecord[] {
  return listArtifacts(threadId).filter((record) => record.wait && record.state === 'open')
}

export type PublishInput = {
  name: string
  title?: string
  kind?: string
  html?: string
  edits?: { old: string; new: string }[]
  baseVersion?: number
  wait?: boolean
  boxActions?: string[]
}

/** Applies edits to the newest HTML: each `old` must occur exactly once; all or none apply. */
export function applyEdits(html: string, edits: { old: string; new: string }[]): string {
  if (edits.length === 0 || edits.length > MAX_EDITS) {
    throw new ArtifactProblem(`edits must hold 1 to ${MAX_EDITS} changes`)
  }
  let result = html
  for (const [index, edit] of edits.entries()) {
    if (typeof edit.old !== 'string' || typeof edit.new !== 'string' || !edit.old) {
      throw new ArtifactProblem(`edit ${index + 1} needs old and new text`)
    }
    const first = result.indexOf(edit.old)
    if (first < 0) throw new ArtifactProblem(`edit ${index + 1}: old text not found`)
    if (result.indexOf(edit.old, first + 1) >= 0) {
      throw new ArtifactProblem(`edit ${index + 1}: old text occurs more than once`)
    }
    result = result.slice(0, first) + edit.new + result.slice(first + edit.old.length)
  }
  return result
}

/** Publishes a new version; earlier open versions of the same name close. */
export function publishArtifact(threadId: string, input: PublishInput): ArtifactRecord {
  if (!NAME_PATTERN.test(input.name)) {
    throw new ArtifactProblem('name must be lowercase letters, digits, and hyphens, at most 48')
  }
  if (input.html !== undefined && input.edits !== undefined) {
    throw new ArtifactProblem('give html or edits, not both')
  }
  const current = readArtifact(threadId, input.name)
  if (current && input.baseVersion !== undefined && input.baseVersion !== current.record.version) {
    throw new ArtifactProblem(
      `conflict: the newest version is ${current.record.version}, not ${input.baseVersion}. Its HTML:\n${current.html}`
    )
  }
  let html: string
  if (input.edits !== undefined) {
    if (!current) throw new ArtifactProblem('edits need an existing artifact; give html')
    html = applyEdits(current.html, input.edits)
  } else if (input.html !== undefined) {
    html = input.html
  } else {
    throw new ArtifactProblem('give html or edits')
  }
  if (!html.trim()) throw new ArtifactProblem('html is empty')
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw new ArtifactProblem('html is larger than 256 KB')
  }
  const title = (input.title ?? current?.record.title ?? '').trim()
  if (!title || title.length > 120) throw new ArtifactProblem('title must be 1 to 120 characters')
  const kind = (input.kind ?? current?.record.kind) as ArtifactKind | undefined
  if (!kind || !ARTIFACT_KINDS.includes(kind)) {
    throw new ArtifactProblem('kind must be report, decision, or plan')
  }
  if (!current) {
    if (kind === 'plan' && listArtifacts(threadId).some((record) => record.kind === 'plan')) {
      throw new ArtifactProblem('a conversation has at most one plan; update it instead')
    }
    if (listArtifacts(threadId).length >= MAX_PER_THREAD) {
      throw new ArtifactProblem(`a conversation holds at most ${MAX_PER_THREAD} artifacts`)
    }
  }
  const version = (current?.record.version ?? 0) + 1
  const now = Date.now()
  if (input.boxActions !== undefined && (kind !== 'decision' || /^ask-\d+$/.test(input.name))) {
    throw new ArtifactProblem('boxActions requires a decision, not a report, plan or ask_user question')
  }
  const decision = input.boxActions === undefined ? undefined : bindDecision(threadId, input.boxActions)
  const wait = input.wait === true && (!!decision || controlsOf(html).length > 0 || actionsOf(html).length > 0)
  table()
    .prepare(`UPDATE artifacts SET state = 'closed', updated_at = ? WHERE thread_id = ? AND name = ? AND state = 'open'`)
    .run(now, threadId, input.name)
  table()
    .prepare(`INSERT INTO artifacts (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?, ?)`)
    .run(threadId, input.name, version, kind, title, html, wait ? 1 : 0, now, now, decision ? JSON.stringify(decision) : null)
  table()
    .prepare('DELETE FROM artifacts WHERE thread_id = ? AND name = ? AND version <= ?')
    .run(threadId, input.name, version - KEPT_VERSIONS - 1)
  return readArtifact(threadId, input.name, version)!.record
}

/** Closes every waiting artifact, when the user stops the run instead of answering. */
export function closeWaiting(threadId: string): void {
  table()
    .prepare(`UPDATE artifacts SET state = 'closed', updated_at = ? WHERE thread_id = ? AND state = 'open' AND wait = 1`)
    .run(Date.now(), threadId)
}

export type Control = { name: string; type: 'choice' | 'text' | 'range'; multiple: boolean; options: { value: string; label: string }[] }

const decode = (text: string) =>
  text
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()

const attribute = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ??
  new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag)?.[1]

/** The answerable controls an artifact declares, read from its og-* tags. */
export function controlsOf(html: string): Control[] {
  const controls: Control[] = []
  for (const match of html.matchAll(/<og-choice\b([^>]*)>([\s\S]*?)<\/og-choice>/gi)) {
    const name = attribute(match[1]!, 'name')
    if (!name) continue
    const options = [...match[2]!.matchAll(/<og-option\b([^>]*)>([\s\S]*?)<\/og-option>/gi)].map((option) => ({
      value: attribute(option[1]!, 'value') ?? decode(option[2]!),
      label: decode(option[2]!),
    }))
    controls.push({ name, type: 'choice', multiple: /\smultiple\b/i.test(match[1]!), options })
  }
  for (const match of html.matchAll(/<og-(text|range)\b([^>]*)>/gi)) {
    const name = attribute(match[2]!, 'name')
    if (name) controls.push({ name, type: match[1]!.toLowerCase() as 'text' | 'range', multiple: false, options: [] })
  }
  return controls
}

export function actionsOf(html: string): string[] {
  return [...html.matchAll(/<og-action\b([^>]*)>([\s\S]*?)<\/og-action>/gi)].map(
    (match) => attribute(match[1]!, 'value') ?? decode(match[2]!)
  )
}

export type ResponseInput = {
  version: number
  values: Record<string, unknown>
  comments: unknown
  action?: unknown
  boxAction?: unknown
  boxNote?: unknown
  by?: { id: number; name: string }
}

/**
 * Records the user's answer to the newest open version and returns it with a
 * one-line summary for the transcript and the message the agent receives.
 */
export function respondToArtifact(
  threadId: string,
  name: string,
  input: ResponseInput,
  user?: GatewayUser
): { record: ArtifactRecord; summary: string; message: string; applied?: ReturnType<typeof takeDecision> } {
  if (JSON.stringify(input).length > MAX_RESPONSE_BYTES) throw new ArtifactProblem('response is too large')
  // Load the viewer's decision before BEGIN: the role and delegation stores lazily migrate
  // on first read, and their schema must survive a rejected action. act rechecks inside.
  const current = readArtifact(threadId, name, undefined, input.boxAction === undefined ? undefined : user)
  if (!current) throw new ArtifactProblem('artifact not found')
  if (current.record.version !== input.version || current.record.state !== 'open') {
    throw new ArtifactProblem('this version is no longer open')
  }
  const database = table()
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = recordAnswer(current, input, user)
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

function recordAnswer(current: { record: ArtifactRecord; html: string }, input: ResponseInput, user?: GatewayUser) {
  const { thread_id: threadId, name } = current.record
  const controls = controlsOf(current.html)
  const values: ArtifactResponse['values'] = {}
  const said: string[] = []
  for (const control of controls) {
    const raw = input.values?.[control.name]
    if (raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0)) continue
    if (control.type === 'choice') {
      const picked = (Array.isArray(raw) ? raw : [raw]).map(String)
      if (!control.multiple && picked.length > 1) throw new ArtifactProblem(`${control.name} takes one choice`)
      const labels = picked.map((value) => {
        const option = control.options.find((item) => item.value === value)
        if (!option) throw new ArtifactProblem(`${value} is not an option of ${control.name}`)
        return option.label
      })
      values[control.name] = control.multiple ? picked : picked[0]!
      said.push(labels.join(', '))
    } else if (control.type === 'range') {
      const number = Number(raw)
      if (!Number.isFinite(number)) throw new ArtifactProblem(`${control.name} must be a number`)
      values[control.name] = number
      said.push(String(number))
    } else {
      const text = String(raw).slice(0, 8000)
      values[control.name] = text
      said.push(text)
    }
  }
  const comments: ArtifactComment[] = Array.isArray(input.comments)
    ? (input.comments as ArtifactComment[])
        .filter((comment) => typeof comment?.text === 'string' && comment.text.trim())
        .slice(0, 50)
        .map((comment) => ({
          anchor: String(comment.anchor ?? 'artifact').slice(0, 200),
          quote: String(comment.quote ?? '').slice(0, 1000),
          text: comment.text.trim().slice(0, 4000),
        }))
    : []
  const actions = actionsOf(current.html)
  const action = typeof input.action === 'string' && actions.includes(input.action) ? input.action : undefined
  let applied: ReturnType<typeof takeDecision> | undefined
  let boxAction: string | undefined
  let boxNote: string | undefined
  if (input.boxAction !== undefined) {
    if (!user || !current.record.decision || typeof input.boxAction !== 'string' || input.action !== undefined) {
      throw new ArtifactProblem('choose one Box action offered by this decision')
    }
    boxAction = input.boxAction
    boxNote = typeof input.boxNote === 'string' ? input.boxNote.trim().slice(0, 4000) : undefined
    applied = takeDecision(threadId, current.record.decision, user, boxAction, boxNote)
  }
  if (said.length === 0 && comments.length === 0 && !action && !applied) {
    throw new ArtifactProblem('the response is empty')
  }
  const isAsk = /^ask-\d+$/.test(name)
  let summary: string
  if (isAsk) {
    const choice = controls.find((control) => control.name === 'answer' && control.type === 'choice')
    const picked = choice ? choice.options.find((option) => option.value === values.answer)?.label : undefined
    const text = typeof values.answer === 'string' && !picked ? values.answer : ''
    const note = typeof values.note === 'string' ? values.note : ''
    summary = [picked ?? text, note].filter(Boolean).join(' — ')
  } else {
    summary = [applied?.summary, boxNote, action, ...said, ...comments.map((comment) => `“${comment.quote}”: ${comment.text}`)]
      .filter(Boolean)
      .join('; ')
  }
  summary = Array.from(summary).slice(0, 300).join('')
  const by = user ? { id: user.id, name: user.username } : input.by
  const response: ArtifactResponse = { version: input.version, values, comments, action, boxAction, boxNote, summary, by, at: Date.now() }
  const result = table()
    .prepare(`UPDATE artifacts SET state = 'answered', response = ?, updated_at = ? WHERE thread_id = ? AND name = ? AND version = ? AND state = 'open'`)
    .run(JSON.stringify(response), Date.now(), threadId, name, input.version)
  if (result.changes !== 1) throw new ArtifactProblem('this version is no longer open')
  const record = readArtifact(threadId, name, input.version)!.record
  const waited = current.record.wait ? ' Your last run ended waiting on it.' : ''
  const who = by ? by.name : 'The user'
  if (applied) {
    const message = `${who} already took this Box action: ${applied.summary}. Do not repeat it.\n${JSON.stringify({ boxAction, boxNote, values, comments })}`
    return { record, summary, message, applied }
  }
  const notesOnly = comments.length > 0 && said.length === 0 && !action
  const message = isAsk
    ? `${who} answered your question "${record.title}": ${summary}`
    : notesOnly
    ? `${who} marked up your artifact "${record.title}" (name ${name}, version ${input.version}) and approved nothing. Publish its next version now with every note below worked in and the rest left as it is; a quote may be a translation of your text. When a note is a question, answer it in your reply.\n\n${JSON.stringify({ comments })}`
    : `${who} responded to your artifact "${record.title}" (name ${name}, version ${input.version}).${waited} Act on it.\n\n${JSON.stringify({ values, comments, action })}`
  return { record, summary, message }
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The HTML of an ask_user question: its choices, and a text field when it allows one. */
export function askHtml(prompt: string, choices: string[], recommended?: number, allowFreeText?: boolean): string {
  const options = choices
    .map((choice, index) => `<og-option value="${index + 1}"${recommended === index ? ' recommended' : ''}>${escapeHtml(choice)}</og-option>`)
    .join('')
  const choice = choices.length >= 2 ? `<og-choice name="answer">${options}</og-choice>` : ''
  const text = allowFreeText || choices.length < 2 ? `<og-text name="${choice ? 'note' : 'answer'}" multiline></og-text>` : ''
  return `<section id="question"><p>${escapeHtml(prompt)}</p>${choice}${text}<og-submit></og-submit></section>`
}

export function nextAskName(threadId: string): string {
  const count = listArtifacts(threadId).filter((record) => /^ask-\d+$/.test(record.name)).length
  return `ask-${count + 1}`
}
