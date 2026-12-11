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
  created_at: number
  updated_at: number
}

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
  `)
  database = db
  return db
}

/** The index database, for modules that keep their own tables in it. */
export const db = open

export function threadFile(id: string): string {
  return join(config.dataDir, 'threads', `${id}.sqlite`)
}

export function createThread(userId: number, title: string, model: string): Thread {
  const now = Date.now()
  const thread: Thread = {
    id: crypto.randomUUID(),
    user_id: userId,
    title,
    model,
    status: 'idle',
    created_at: now,
    updated_at: now,
  }
  open()
    .prepare(
      'INSERT INTO threads (id, user_id, title, model, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(thread.id, userId, title, model, 'idle', now, now)
  return thread
}

export function listThreads(userId: number, limit: number): Thread[] {
  return open()
    .prepare(
      'SELECT id, user_id, title, model, status, created_at, updated_at FROM threads WHERE user_id = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT ?'
    )
    .all(userId, limit) as Thread[]
}

/** The thread when it exists, is not deleted, and belongs to `userId`. */
export function getThread(userId: number, id: string): Thread | undefined {
  return open()
    .prepare(
      'SELECT id, user_id, title, model, status, created_at, updated_at FROM threads WHERE id = ? AND user_id = ? AND deleted = 0'
    )
    .get(id, userId) as Thread | undefined
}

export function runningThreads(): Thread[] {
  return open()
    .prepare(
      "SELECT id, user_id, title, model, status, created_at, updated_at FROM threads WHERE status = 'running' AND deleted = 0"
    )
    .all() as Thread[]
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
