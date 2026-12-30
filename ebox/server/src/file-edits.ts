import { attachmentBytes } from './attachments.ts'
import type { GatewayUser } from './gateway.ts'
import { editFile, OfficeProblem } from './office-files.ts'
import type { FileChange, FileEdit } from './office-files.ts'
import { addSpaceFile, fileByPath, folderOf } from './space-files.ts'
import type { SpaceFile } from './space-files.ts'
import { SpaceProblem } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'

/**
 * Changes Ebox prepares to a file in a desk's folder. People see each one before and after; only when a
 * person confirms do they become the file's next version. The version before stays.
 */

export type EditState = 'pending' | 'saved' | 'dismissed'
export type ProposedEdit = { id: string; space_id: string; path: string; base_version: number; note: string; changes: FileChange[]; state: EditState; decided_by: string | null; created_at: number; file_id: string | null }

let ready = false
function store() {
  const database = db()
  if (!ready) {
    database.exec(`CREATE TABLE IF NOT EXISTS file_edits (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      base_version INTEGER NOT NULL,
      edits TEXT NOT NULL,
      changes TEXT NOT NULL,
      note TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      decided_by TEXT,
      created_at INTEGER NOT NULL
    )`)
    ready = true
  }
  return database
}

export async function proposeEdit(spaceId: string, path: string, edits: FileEdit[], note: string): Promise<ProposedEdit> {
  const file = fileByPath(spaceId, path)
  if (!file) throw new SpaceProblem('file not found', 404)
  const { changes } = editFile(file.path, await attachmentBytes(file.attachment), edits)
  const id = crypto.randomUUID()
  store()
    .prepare('INSERT INTO file_edits (id, space_id, file_id, base_version, edits, changes, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, spaceId, file.id, file.version, JSON.stringify(edits), JSON.stringify(changes), note.trim().slice(0, 500), Date.now())
  return findEdit(spaceId, id)!
}

export function findEdit(spaceId: string, id: string): ProposedEdit | undefined {
  const row = store()
    .prepare('SELECT e.*, f.path FROM file_edits e JOIN space_files f ON f.id = e.file_id WHERE e.space_id = ? AND e.id = ? AND f.deleted = 0')
    .get(spaceId, id) as (Omit<ProposedEdit, 'changes'> & { changes: string; edits: string }) | undefined
  if (!row) return undefined
  const { edits: _edits, ...view } = row
  return { ...view, changes: JSON.parse(row.changes) as FileChange[] }
}

/** Changes to a folder's files that wait for a person, newest first; ones a newer version overtook are gone. */
export function waitingEdits(spaceId: string): ProposedEdit[] {
  const rows = store()
    .prepare(`SELECT e.id FROM file_edits e JOIN space_files f ON f.id = e.file_id WHERE e.space_id = ? AND e.state = 'pending' AND f.deleted = 0 AND f.current = 1 ORDER BY e.created_at DESC LIMIT 20`)
    .all(spaceId) as { id: string }[]
  return rows.map((row) => findEdit(spaceId, row.id)!)
}

const claimed = new Set<string>()

/** Saves proposed changes as the file's next version, or puts them aside. */
export async function decideEdit(user: GatewayUser, space: Space, id: string, save: boolean): Promise<{ edit: ProposedEdit; file: SpaceFile | null }> {
  const edit = findEdit(space.id, id)
  if (!edit) throw new SpaceProblem('these changes no longer exist', 404)
  if (edit.state !== 'pending' || claimed.has(id)) throw new SpaceProblem('these changes were already decided', 409)
  const settle = (state: EditState) => store().prepare('UPDATE file_edits SET state = ?, decided_by = ? WHERE id = ?').run(state, user.username, id)
  if (!save) {
    settle('dismissed')
    return { edit: findEdit(space.id, id)!, file: null }
  }
  claimed.add(id)
  try {
    const current = fileByPath(space.id, edit.path)
    if (!current || current.version !== edit.base_version) throw new SpaceProblem('the file has a newer version since; ask Ebox to make the changes on it', 409)
    const { edits } = store().prepare('SELECT edits FROM file_edits WHERE id = ?').get(id) as { edits: string }
    const { bytes } = editFile(current.path, await attachmentBytes(current.attachment), JSON.parse(edits) as FileEdit[])
    const file = await addSpaceFile(user, space, new File([bytes], current.path.slice(current.path.lastIndexOf('/') + 1), { type: current.mime }), folderOf(current.path))
    settle('saved')
    return { edit: findEdit(space.id, id)!, file }
  } catch (error) {
    if (error instanceof OfficeProblem) throw new SpaceProblem(error.message)
    throw error
  } finally {
    claimed.delete(id)
  }
}
