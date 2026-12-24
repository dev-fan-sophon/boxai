import { Hono } from 'hono'

import type { AuthEnv } from './auth.ts'
import { findProduced, producedBytes } from './produced.ts'
import { thumbnail } from './pictures.ts'
import { threadFor } from './spaces.ts'
import { db } from './store.ts'

/**
 * Picture recipes people keep: the words that made a picture they liked, with
 * its preview, for themselves or for the whole team. The built-in ones
 * (hiring poster, ID photo, and so on) live in the web app.
 */
type Saved = { id: string; name: string; prompt: string; scope: 'me' | 'team'; user_id: number; by_name: string; created_at: number }

const MAX_TEMPLATES = 60

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS image_templates (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      by_name TEXT NOT NULL,
      scope TEXT NOT NULL,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      preview BLOB,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS image_templates_team ON image_templates (workspace_id, created_at DESC);
  `)
  ready = true
  return database
}

const MINE = `FROM image_templates WHERE workspace_id = ? AND (scope = 'team' OR user_id = ?)`

export const imageTemplateRoutes = new Hono<AuthEnv>()

imageTemplateRoutes.get('/image-templates', (c) => {
  const user = c.get('user')
  const rows = store().prepare(`SELECT id, name, prompt, scope, user_id, by_name, created_at, preview IS NOT NULL AS preview ${MINE} ORDER BY created_at DESC LIMIT ?`).all(user.workspace?.id ?? 0, user.id, MAX_TEMPLATES) as (Saved & { preview: number })[]
  const admin = user.workspace?.role === 'admin'
  return c.json({ success: true, data: rows.map(({ user_id, preview, ...row }) => ({ ...row, preview: preview === 1, can_delete: user_id === user.id || admin })) })
})

imageTemplateRoutes.post('/image-templates', async (c) => {
  const user = c.get('user')
  const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const name = typeof body.name === 'string' ? Array.from(body.name.trim()).slice(0, 60).join('') : ''
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 4000) : ''
  if (!name || !prompt) return c.json({ success: false, message: 'a template needs a name and a prompt' }, 400)
  if (!user.workspace || user.workspace.status !== 1) return c.json({ success: false, message: 'join a team first' }, 403)
  const { count } = store().prepare(`SELECT COUNT(*) AS count ${MINE}`).get(user.workspace.id, user.id) as { count: number }
  if (count >= MAX_TEMPLATES) return c.json({ success: false, message: 'too many templates; delete one first' }, 409)
  // The preview is the picture it came from, only when this person may open that conversation.
  const thread = typeof body.thread_id === 'string' ? threadFor(user, body.thread_id) : undefined
  const asset = thread && (await findProduced(thread, 10, (item) => item.asset_id === body.asset_id && item.mime.startsWith('image/')))
  const preview = asset ? await producedBytes(thread, asset.asset_id).then(thumbnail).catch(() => null) : null
  const id = crypto.randomUUID()
  store()
    .prepare('INSERT INTO image_templates (id, workspace_id, user_id, by_name, scope, name, prompt, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.workspace.id, user.id, user.username, body.scope === 'team' ? 'team' : 'me', name, prompt, preview, Date.now())
  return c.json({ success: true, data: { id } })
})

imageTemplateRoutes.get('/image-templates/:id/preview', (c) => {
  const user = c.get('user')
  const row = store().prepare(`SELECT preview ${MINE} AND id = ?`).get(user.workspace?.id ?? 0, user.id, c.req.param('id')) as { preview: Uint8Array | null } | undefined
  if (!row?.preview) return c.json({ success: false, message: 'no preview' }, 404)
  return c.body(Buffer.from(row.preview), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400' })
})

/** Whoever saved a template, or a team admin, deletes it. */
imageTemplateRoutes.delete('/image-templates/:id', (c) => {
  const user = c.get('user')
  const admin = user.workspace?.role === 'admin' ? 1 : 0
  const { changes } = store().prepare(`DELETE ${MINE} AND id = ? AND (user_id = ? OR ? = 1)`).run(user.workspace?.id ?? 0, user.id, c.req.param('id'), user.id, admin)
  return changes === 1 ? c.json({ success: true }) : c.json({ success: false, message: 'template not found' }, 404)
})
