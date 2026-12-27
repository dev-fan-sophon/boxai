import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { boxOf, canSeeConversation, findTask } from './box.ts'
import type { BoxDefinition } from './box.ts'
import { findChat } from './chat.ts'
import type { GatewayUser } from './gateway.ts'
import { fold } from './space-files.ts'
import { listSpaces } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db, threadFile } from './store.ts'
import type { Thread } from './store.ts'

/**
 * Finding a conversation again: by its title, its task number, what was said in it, or a file sent in it.
 * What people and Ebox wrote is copied into the index database, folded so "xin nghi" finds "xin nghỉ" and
 * two Chinese characters are enough. A search only looks where the person may read.
 */

let ready = false
function store() {
  const database = db()
  if (!ready) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS thread_texts (
        thread_id TEXT NOT NULL,
        entry_id INTEGER NOT NULL,
        text TEXT NOT NULL,
        folded TEXT NOT NULL,
        PRIMARY KEY (thread_id, entry_id)
      );
      CREATE TABLE IF NOT EXISTS thread_indexed (thread_id TEXT PRIMARY KEY, upto INTEGER NOT NULL);
    `)
    ready = true
  }
  return database
}

type Part = { type: string; text?: string }
type StoredEntry = { kind: string; data?: { text?: string; attachments?: { name: string }[] }; model?: { role: string; content: string | Part[] }[] }

/** What a person reads of an entry: their words with file names, or Ebox's answer. Tool results are not searched. */
function textOf(entry: StoredEntry): string {
  if (entry.kind === 'boxai.user') return [entry.data?.text ?? '', ...(entry.data?.attachments ?? []).map((file) => file.name)].filter(Boolean).join('\n')
  if (entry.kind !== 'pi.user' && entry.kind !== 'pi.assistant') return ''
  const content = entry.model?.[0]?.content
  if (typeof content === 'string') return content
  return (content ?? []).flatMap((part) => (part.type === 'text' && part.text ? [part.text] : [])).join('\n')
}

function keep(threadId: string, entryId: number, text: string): void {
  const trimmed = text.trim().slice(0, 20_000)
  if (trimmed) store().prepare('INSERT OR REPLACE INTO thread_texts (thread_id, entry_id, text, folded) VALUES (?, ?, ?, ?)').run(threadId, entryId, trimmed, fold(trimmed))
}

/** Copies what was said since the last time. Reads the conversation's file directly, so it need not be open. */
export function indexConversation(threadId: string): void {
  const path = threadFile(threadId)
  if (!existsSync(path)) return
  const database = store()
  const upto = (database.prepare('SELECT upto FROM thread_indexed WHERE thread_id = ?').get(threadId) as { upto: number } | undefined)?.upto ?? 0
  const conversation = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = conversation
      .prepare('SELECT id, record FROM entries WHERE id > ? AND conversation_id = (SELECT MIN(id) FROM conversations) ORDER BY id')
      .all(upto) as { id: number; record: string }[]
    for (const row of rows) keep(threadId, row.id, textOf(JSON.parse(row.record) as StoredEntry))
    if (rows.length > 0) database.prepare('INSERT OR REPLACE INTO thread_indexed (thread_id, upto) VALUES (?, ?)').run(threadId, rows.at(-1)!.id)
  } catch (error) {
    console.error(`ebox could not index thread ${threadId}:`, error)
  } finally {
    conversation.close()
  }
}

/** Conversations from before the index existed. */
export function indexMissing(): void {
  const rows = store().prepare('SELECT id FROM threads WHERE deleted = 0 AND id NOT IN (SELECT thread_id FROM thread_indexed)').all() as { id: string }[]
  for (const { id } of rows) indexConversation(id)
}

/** A withdrawn file is no longer found by its name. */
export function forgetFile(threadId: string, name: string): void {
  const rows = store().prepare('SELECT entry_id, text FROM thread_texts WHERE thread_id = ? AND instr(text, ?) > 0').all(threadId, name) as { entry_id: number; text: string }[]
  for (const row of rows) {
    const text = row.text.split('\n').filter((line) => line !== name).join('\n')
    store().prepare('UPDATE thread_texts SET text = ?, folded = ? WHERE thread_id = ? AND entry_id = ?').run(text, fold(text), threadId, row.entry_id)
  }
}

export type FoundThread = {
  id: string
  title: string
  space: { id: string; name: string } | null
  number: number | null
  stage_label: string | null
  /** The stage's label in the languages its desk agreed on. */
  translations?: BoxDefinition['translations']
  updated_at: number
  /** The words around what matched, when it was not the title or number. */
  snippet: string | null
}

const MAX_FOUND = 30

/** The text around the first match, on one line. */
function snippet(text: string, wanted: string): string {
  const flat = text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ')
  // Folding drops only combining marks, so positions in composed text line up.
  const at = fold(flat.normalize('NFC')).indexOf(wanted.replace(/\s+/g, ' '))
  const start = Math.max(0, at - 30)
  return `${start > 0 ? '…' : ''}${flat.normalize('NFC').slice(start, start + 120)}${start + 120 < flat.length ? '…' : ''}`
}

export function searchThreads(user: GatewayUser, query: string): FoundThread[] {
  const wanted = fold(query.trim())
  if (!wanted) return []
  const spaces = new Map(listSpaces(user).map((space) => [space.id, space] as [string, Space]))
  const number = /^#?(\d{1,9})$/.exec(query.trim())?.[1]
  const threads = store()
    .prepare(
      `SELECT id, user_id, title, model, status, space_id, created_at, updated_at FROM threads
       WHERE deleted = 0 AND ((space_id IS NULL AND user_id = ?1) OR space_id IN (SELECT value FROM json_each(?2))) ORDER BY updated_at DESC`
    )
    .all(user.id, JSON.stringify([...spaces.keys()])) as Thread[]
  const said = new Map<string, string>()
  const rows = store()
    .prepare(
      `SELECT x.thread_id, x.text FROM thread_texts x JOIN threads t ON t.id = x.thread_id
       WHERE t.deleted = 0 AND ((t.space_id IS NULL AND t.user_id = ?1) OR t.space_id IN (SELECT value FROM json_each(?2))) AND instr(x.folded, ?3) > 0
       ORDER BY x.entry_id DESC LIMIT 2000`
    )
    .all(user.id, JSON.stringify([...spaces.keys()]), wanted) as { thread_id: string; text: string }[]
  for (const row of rows) if (!said.has(row.thread_id)) said.set(row.thread_id, row.text)
  const chat = findChat(threads.filter((thread) => thread.space_id).map((thread) => thread.id), (text) => fold(text).includes(wanted))
  for (const [id, text] of chat) if (!said.has(id)) said.set(id, text)

  const ranked: [number, FoundThread][] = []
  for (const thread of threads) {
    const space = thread.space_id ? spaces.get(thread.space_id) : undefined
    const titled = fold(thread.title).includes(wanted)
    const task = space && (number !== undefined || titled || said.has(thread.id)) ? findTask(thread.id) : undefined
    const numbered = number !== undefined && task?.number === Number(number)
    if (!numbered && !titled && !said.has(thread.id)) continue
    if (space && !canSeeConversation(user, space, thread.id)) continue
    const definition = task && space ? boxOf(space.id).definition : undefined
    const label = definition?.stages.find((stage) => stage.id === task!.stage)?.label
    ranked.push([
      numbered ? 0 : titled ? 1 : 2,
      {
        id: thread.id,
        title: thread.title,
        space: space ? { id: space.id, name: space.name } : null,
        number: task?.number ?? null,
        stage_label: label ?? null,
        ...(label && definition?.translations ? { translations: Object.fromEntries(Object.entries(definition.translations).flatMap(([lang, words]) => (words?.[label] ? [[lang, { [label]: words[label] }]] : []))) } : {}),
        updated_at: thread.updated_at,
        snippet: numbered || titled ? null : snippet(said.get(thread.id)!, wanted),
      },
    ])
  }
  return ranked.sort((a, b) => a[0] - b[0] || b[1].updated_at - a[1].updated_at).slice(0, MAX_FOUND).map(([, found]) => found)
}
