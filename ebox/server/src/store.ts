import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { config } from './config.ts'

/**
 * The thread index: which conversations a user has, for the sidebar. The
 * conversations themselves live in one pi-durable SQLite file each, so the
 * index holds only what a list needs.
 */

export type ThreadStatus = 'idle' | 'running' | 'error'

export type Thread = {
  id: string
  user_id: number
  title: string
  model: string
  status: ThreadStatus
  /** The Space the thread belongs to, or null for a private thread. */
  space_id: string | null
  created_at: number
  updated_at: number
}

const THREAD_COLUMNS = 'id, user_id, title, model, status, space_id, created_at, updated_at'

let database: DatabaseSync | undefined

function open(): DatabaseSync {
  if (database) return database
  mkdirSync(join(config.dataDir, 'threads'), { recursive: true })
  const db = new DatabaseSync(join(config.dataDir, 'index.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS threads_user_updated ON threads (user_id, deleted, updated_at DESC);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      subscription TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id);
    CREATE TABLE IF NOT EXISTS artifacts (
      thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      html TEXT NOT NULL,
      wait INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'open',
      response TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (thread_id, name, version)
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      asset_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      status TEXT NOT NULL,
      text TEXT,
      error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'workspace',
      created_by INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS spaces_workspace ON spaces (workspace_id, archived, updated_at DESC);
    CREATE TABLE IF NOT EXISTS space_members (
      space_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (space_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS thread_participants (
      thread_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      PRIMARY KEY (thread_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS space_files (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      workspace_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      attachment_id TEXT NOT NULL,
      uploaded_by INTEGER NOT NULL,
      uploader_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS space_files_space ON space_files (space_id, deleted, path);
    CREATE INDEX IF NOT EXISTS space_files_attachment ON space_files (attachment_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS space_files_fts USING fts5(
      file_id UNINDEXED, path, text, tokenize = 'trigram remove_diacritics 1'
    );
  `)
  const attachmentColumns = db.prepare('PRAGMA table_info(attachments)').all() as { name: string }[]
  if (!attachmentColumns.some((column) => column.name === 'withdrawn_at')) {
    db.exec('ALTER TABLE attachments ADD COLUMN withdrawn_at INTEGER; ALTER TABLE attachments ADD COLUMN withdrawn_by TEXT; ALTER TABLE attachments ADD COLUMN voided INTEGER NOT NULL DEFAULT 0')
  }
  const threadColumns = db.prepare('PRAGMA table_info(threads)').all() as { name: string }[]
  if (!threadColumns.some((column) => column.name === 'space_id')) {
    db.exec('ALTER TABLE threads ADD COLUMN space_id TEXT')
  }
  if (!threadColumns.some((column) => column.name === 'last_writer')) {
    db.exec('ALTER TABLE threads ADD COLUMN last_writer INTEGER')
  }
  db.exec('CREATE INDEX IF NOT EXISTS threads_space_updated ON threads (space_id, deleted, updated_at DESC)')
  database = db
  return db
}

/** The index database, for modules that keep their own tables in it. */
export const db = open

export function threadFile(id: string): string {
  return join(config.dataDir, 'threads', `${id}.sqlite`)
}

export function createThread(userId: number, title: string, model: string, spaceId: string | null = null): Thread {
  const now = Date.now()
  const thread: Thread = {
    id: crypto.randomUUID(),
    user_id: userId,
    title,
    model,
    status: 'idle',
    space_id: spaceId,
    created_at: now,
    updated_at: now,
  }
  open()
    .prepare(`INSERT INTO threads (${THREAD_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(thread.id, userId, title, model, 'idle', spaceId, now, now)
  return thread
}

/** The user's own conversations, newest first: private ones, and those on desks they started or wrote in. Callers check desk access. */
export function listThreads(userId: number, limit: number): Thread[] {
  return open()
    .prepare(
      `SELECT ${THREAD_COLUMNS} FROM threads WHERE deleted = 0 AND
         (user_id = ?1 OR (space_id IS NOT NULL AND id IN (SELECT thread_id FROM thread_participants WHERE user_id = ?1)))
       ORDER BY updated_at DESC LIMIT ?2`
    )
    .all(userId, limit) as Thread[]
}

/** Who wrote to Ebox last in a conversation: the person its tools act for. */
export function speakerOf(thread: { id: string; user_id: number }): number {
  const row = open().prepare('SELECT last_writer FROM threads WHERE id = ?').get(thread.id) as { last_writer: number | null } | undefined
  return row?.last_writer ?? thread.user_id
}

export function setSpeaker(threadId: string, userId: number): void {
  open().prepare('UPDATE threads SET last_writer = ? WHERE id = ?').run(userId, threadId)
}

/** The thread when it exists, is not deleted, and belongs to `userId`. */
export function getThread(userId: number, id: string): Thread | undefined {
  return open()
    .prepare(`SELECT ${THREAD_COLUMNS} FROM threads WHERE id = ? AND user_id = ? AND deleted = 0`)
    .get(id, userId) as Thread | undefined
}

/** The thread whoever owns it; callers check access. */
export function findThread(id: string): Thread | undefined {
  return open()
    .prepare(`SELECT ${THREAD_COLUMNS} FROM threads WHERE id = ? AND deleted = 0`)
    .get(id) as Thread | undefined
}

export function spaceThreads(spaceId: string, limit: number): Thread[] {
  return open()
    .prepare(`SELECT ${THREAD_COLUMNS} FROM threads WHERE space_id = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT ?`)
    .all(spaceId, limit) as Thread[]
}

export function runningThreads(): Thread[] {
  return open()
    .prepare(`SELECT ${THREAD_COLUMNS} FROM threads WHERE status = 'running' AND deleted = 0`)
    .all() as Thread[]
}

/** Records who wrote in a thread, so they are named and notified. */
export function addParticipant(threadId: string, userId: number, username: string): void {
  open()
    .prepare(
      'INSERT INTO thread_participants (thread_id, user_id, username) VALUES (?, ?, ?) ON CONFLICT (thread_id, user_id) DO UPDATE SET username = excluded.username'
    )
    .run(threadId, userId, username)
}

export function participants(threadId: string): { user_id: number; username: string }[] {
  return open()
    .prepare('SELECT user_id, username FROM thread_participants WHERE thread_id = ? ORDER BY rowid')
    .all(threadId) as { user_id: number; username: string }[]
}

export function updateThread(
  id: string,
  change: Partial<Pick<Thread, 'title' | 'model' | 'status'>>
): void {
  const fields = Object.entries(change).filter(([, value]) => value !== undefined)
  if (fields.length === 0) return
  const sets = fields.map(([key]) => `${key} = ?`).join(', ')
  open()
    .prepare(`UPDATE threads SET ${sets}, updated_at = ? WHERE id = ?`)
    .run(...fields.map(([, value]) => value as string), Date.now(), id)
}

export function deleteThread(id: string): void {
  open().prepare('UPDATE threads SET deleted = 1 WHERE id = ?').run(id)
}

/** A browser's Web Push subscription, as PushSubscription.toJSON() gives it. */
export type PushSubscriptionJson = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export function savePushSubscription(userId: number, subscription: PushSubscriptionJson): void {
  open()
    .prepare(
      'INSERT INTO push_subscriptions (endpoint, user_id, subscription, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, subscription = excluded.subscription'
    )
    .run(subscription.endpoint, userId, JSON.stringify(subscription), Date.now())
}

export function deletePushSubscription(endpoint: string, userId?: number): void {
  if (userId === undefined) {
    open().prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint)
    return
  }
  open().prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, userId)
}

export function pushSubscriptions(userId: number): PushSubscriptionJson[] {
  const rows = open()
    .prepare('SELECT subscription FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as { subscription: string }[]
  return rows.map((row) => JSON.parse(row.subscription) as PushSubscriptionJson)
}
