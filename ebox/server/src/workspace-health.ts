import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'

import { config } from './config.ts'
import { MAX_BYTES_PER_WORKSPACE } from './space-files.ts'
import { db } from './store.ts'

// Outside the public nginx prefixes. Never register this route on the demo,
// a development login bypass, or a non-loopback listener.
export const workspaceHealth = new Hono()
if (config.host === '127.0.0.1' && !config.demoCode && !config.devUserId) {
  workspaceHealth.get('/internal/workspaces/:id/health', (c) => {
    c.header('Cache-Control', 'no-store')
    const expected = Buffer.from(config.internalSecret)
    const supplied = Buffer.from(c.req.header('X-BoxAI-Internal-Secret') ?? '')
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return c.notFound()
    const id = Number(c.req.param('id'))
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== c.req.param('id')) return c.notFound()

    // Match the upload quota: archived spaces and prior versions still count.
    // Aggregate independently so threads never multiply file sizes or vice versa.
    const metrics = db().prepare(`
      SELECT * FROM (
        SELECT COUNT(*) FILTER (WHERE archived = 0) AS active_spaces,
               COUNT(*) FILTER (WHERE archived = 1) AS archived_spaces
          FROM spaces WHERE workspace_id = ?
      ) CROSS JOIN (
        SELECT COUNT(*) AS threads,
               COUNT(*) FILTER (WHERE t.status = 'running') AS running_threads,
               COUNT(*) FILTER (WHERE t.status = 'error') AS error_threads
          FROM spaces s JOIN threads t ON t.space_id = s.id
         WHERE s.workspace_id = ? AND t.deleted = 0
      ) CROSS JOIN (
        SELECT COALESCE(SUM(a.size), 0) AS storage_used_bytes,
               COUNT(*) AS file_versions,
               COUNT(*) FILTER (WHERE f.current = 1) AS current_files,
               COUNT(*) FILTER (WHERE f.current = 1 AND a.status = 'processing') AS processing_files,
               COUNT(*) FILTER (WHERE f.current = 1 AND a.status = 'failed') AS failed_files
          FROM spaces s JOIN space_files f ON f.space_id = s.id AND f.workspace_id = s.workspace_id
          JOIN attachments a ON a.id = f.attachment_id
         WHERE s.workspace_id = ? AND f.deleted = 0
      )
    `).get(id, id, id)
    return c.json({ ...metrics, storage_limit_bytes: MAX_BYTES_PER_WORKSPACE })
  })
}
