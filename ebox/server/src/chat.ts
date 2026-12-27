import { EventEmitter } from 'node:events'

import { db } from './store.ts'

/**
 * In a Space task, a message goes to the agent unless it mentions colleagues
 * and not @ebox: then it is chat between people. It shows in the task between the agent's
 * entries (after `after_entry`), reaches the people it mentions as a push,
 * and the agent reads it with the next message that is for it.
 */

export type ChatAttachment = { id: string; name: string; mime: string; size: number }

export type ChatMessage = {
  id: number
  thread_id: string
  user_id: number
  author: string
  /** Who the author is in the Space, such as "manager · Accounting", for the agent and the transcript. */
  badge: string
  text: string
  attachments: ChatAttachment[]
  mentions: number[]
  /** The last conversation entry when it was sent; the transcript places it after that entry. */
  after_entry: number
  created_at: number
}

/** `@ebox` or `@boxai` anywhere in a message calls the agent. */
export function callsAgent(text: string): boolean {
  return /(^|[^\w@])@(ebox|boxai)(?![\w])/i.test(text)
}

/** The usernames a message @mentions, lowercased; an address such as an@ebox.vn is not a mention. */
export function mentionedHandles(text: string): Set<string> {
  return new Set([...text.matchAll(/(?:^|[^\w@.])@([\w.-]*\w)/g)].map((match) => match[1]!.toLowerCase()))
}

const events = new EventEmitter()
events.setMaxListeners(0)

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      author TEXT NOT NULL,
      badge TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      attachments TEXT NOT NULL DEFAULT '[]',
      mentions TEXT NOT NULL DEFAULT '[]',
      after_entry INTEGER NOT NULL,
      delivered INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages (thread_id, id);
  `)
  ready = true
  return database
}

type Row = Omit<ChatMessage, 'attachments' | 'mentions'> & { attachments: string; mentions: string }

const read = (row: Row): ChatMessage => ({
  ...row,
  attachments: JSON.parse(row.attachments) as ChatAttachment[],
  mentions: JSON.parse(row.mentions) as number[],
})

const COLUMNS = 'id, thread_id, user_id, author, badge, text, attachments, mentions, after_entry, created_at'

export function addChat(input: Omit<ChatMessage, 'id' | 'created_at'>): ChatMessage {
  const created_at = Date.now()
  const result = store()
    .prepare(
      'INSERT INTO chat_messages (thread_id, user_id, author, badge, text, attachments, mentions, after_entry, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      input.thread_id,
      input.user_id,
      input.author,
      input.badge,
      input.text,
      JSON.stringify(input.attachments),
      JSON.stringify(input.mentions),
      input.after_entry,
      created_at
    )
  const message: ChatMessage = { ...input, id: Number(result.lastInsertRowid), created_at }
  events.emit(input.thread_id, message)
  return message
}

export function threadChat(threadId: string, limit = 500): ChatMessage[] {
  const rows = store()
    .prepare(`SELECT ${COLUMNS} FROM chat_messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?`)
    .all(threadId, limit) as Row[]
  return rows.reverse().map(read)
}

/** Chat the agent has not read yet, oldest first; reading it marks it read. */
export function unseenChat(threadId: string): ChatMessage[] {
  const database = store()
  const rows = database.prepare(`SELECT ${COLUMNS} FROM chat_messages WHERE thread_id = ? AND delivered = 0 ORDER BY id`).all(threadId) as Row[]
  if (rows.length > 0) database.prepare('UPDATE chat_messages SET delivered = 1 WHERE thread_id = ? AND id <= ?').run(threadId, rows.at(-1)!.id)
  return rows.map(read)
}

/** Calls `listener` with each new chat message in a thread until the returned function is called. */
export function onChat(threadId: string, listener: (message: ChatMessage) => void): () => void {
  events.on(threadId, listener)
  return () => events.off(threadId, listener)
}

/** The newest message in each of these threads whose words or file names pass `matches`. */
export function findChat(threadIds: string[], matches: (text: string) => boolean): Map<string, string> {
  const rows = store()
    .prepare(`SELECT ${COLUMNS} FROM chat_messages WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 5000`)
    .all(JSON.stringify(threadIds)) as Row[]
  const found = new Map<string, string>()
  for (const message of rows.map(read)) {
    const text = [message.text, ...message.attachments.map((file) => file.name)].join('\n')
    if (!found.has(message.thread_id) && matches(text)) found.set(message.thread_id, text)
  }
  return found
}
