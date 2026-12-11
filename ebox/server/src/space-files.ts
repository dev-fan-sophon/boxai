import { addAttachment, findAttachment, isImage } from './attachments.ts'
import type { Attachment, AttachmentStatus } from './attachments.ts'
import { SpaceProblem } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'

/**
 * A Space's folder. Originals are stored like attachments (the uploader's
 * gateway assets, kept in R2) and read into text by the gateway; the text is
 * indexed with SQLite FTS5 trigrams with diacritics removed, so Vietnamese
 * matches without tones and Chinese matches by substring. The agent browses
 * the folder with list, search, and read, and only ever sees its own Space.
 */

export const MAX_FILES_PER_SPACE = 5000
/** What one team may keep across its Spaces' folders. */
export const MAX_BYTES_PER_WORKSPACE = 5 * 1024 * 1024 * 1024
const MAX_PATH_CHARS = 400

export type SpaceFile = {
  id: string
  path: string
  name: string
  mime: string
  size: number
  status: AttachmentStatus
  error: string | null
  uploaded_by: number
  uploader_name: string
  created_at: number
}

type Row = SpaceFile & { attachment_id: string }

const SELECT = `SELECT f.id, f.path, a.name, a.mime, a.size, a.status, a.error, f.uploaded_by, f.uploader_name, f.created_at, f.attachment_id
  FROM space_files f JOIN attachments a ON a.id = f.attachment_id`

/** Folder paths are slash-separated names without empty, dot, or dot-dot parts. */
export function normalizeFolder(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return ''
  if (typeof raw !== 'string') throw new SpaceProblem('invalid folder')
  const parts = raw.split('/').map((part) => part.trim()).filter(Boolean)
  for (const part of parts) {
    if (part === '.' || part === '..' || Array.from(part).length > 100 || /[\\\u0000-\u001f]/.test(part)) {
      throw new SpaceProblem('invalid folder')
    }
  }
  return parts.join('/')
}

function cleanName(name: string): string {
  const cleaned = name.replace(/[/\\\u0000-\u001f]/g, '_').trim()
  return Array.from(cleaned || 'file').slice(-120).join('')
}

/** A path in the Space not taken yet: "report.pdf", then "report (2).pdf". */
function freePath(spaceId: string, folder: string, name: string): string {
  const taken = db().prepare('SELECT 1 FROM space_files WHERE space_id = ? AND path = ? AND deleted = 0')
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let n = 1; ; n += 1) {
    const candidate = (folder ? `${folder}/` : '') + (n === 1 ? name : `${stem} (${n})${ext}`)
    if (!taken.get(spaceId, candidate)) return candidate
  }
}

/**
 * The index holds folded text: FTS5's remove_diacritics drops tones but keeps
 * “đ” a letter of its own, so “dem” would never find “đêm”.
 */
function index(fileId: string, path: string, text: string | null): void {
  const database = db()
  database.prepare('DELETE FROM space_files_fts WHERE file_id = ?').run(fileId)
  database.prepare('INSERT INTO space_files_fts (file_id, path, text) VALUES (?, ?, ?)').run(fileId, fold(path), fold(text ?? ''))
}

const INDEX_VERSION = 1

/** Rebuilds the index once when the way text is folded changes. */
export function migrateSpaceIndex(): void {
  const database = db()
  const { user_version: version } = database.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version >= INDEX_VERSION) return
  const rows = database
    .prepare(
      `SELECT f.id, f.path, a.status, a.text FROM space_files f JOIN attachments a ON a.id = f.attachment_id WHERE f.deleted = 0`
    )
    .all() as { id: string; path: string; status: AttachmentStatus; text: string | null }[]
  for (const row of rows) index(row.id, row.path, row.status === 'ready' ? row.text : null)
  database.exec(`PRAGMA user_version = ${INDEX_VERSION}`)
}

/** Indexes every Space file stored as this attachment, once its text is read. */
function indexAttachment(attachment: Attachment): void {
  const rows = db()
    .prepare('SELECT id, path FROM space_files WHERE attachment_id = ? AND deleted = 0')
    .all(attachment.id) as { id: string; path: string }[]
  for (const row of rows) index(row.id, row.path, attachment.status === 'ready' ? attachment.text : null)
}

export async function addSpaceFile(
  user: { id: number; username: string; group: string },
  space: Space,
  file: File,
  folderInput: unknown
): Promise<SpaceFile> {
  const folder = normalizeFolder(folderInput)
  const usage = db()
    .prepare(
      `SELECT COUNT(*) AS files, COALESCE(SUM(CASE WHEN f.space_id = ? THEN 1 ELSE 0 END), 0) AS here, COALESCE(SUM(a.size), 0) AS bytes
       FROM space_files f JOIN attachments a ON a.id = f.attachment_id WHERE f.workspace_id = ? AND f.deleted = 0`
    )
    .get(space.id, space.workspace_id) as { here: number; bytes: number }
  if (usage.here >= MAX_FILES_PER_SPACE) throw new SpaceProblem('this space has reached 5000 files')
  if (usage.bytes + file.size > MAX_BYTES_PER_WORKSPACE) throw new SpaceProblem('your team has used its 5 GB of file storage')
  const path = freePath(space.id, folder, cleanName(file.name || 'file'))
  if (Array.from(path).length > MAX_PATH_CHARS) throw new SpaceProblem('the file path is too long')
  const attachment = await addAttachment(user, file, indexAttachment)
  const id = crypto.randomUUID()
  db()
    .prepare(
      'INSERT INTO space_files (id, space_id, workspace_id, path, attachment_id, uploaded_by, uploader_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(id, space.id, space.workspace_id, path, attachment.id, user.id, user.username, Date.now())
  // Images are ready at once, and a document's read may already have finished.
  const current = findAttachment(attachment.id)
  if (current && current.status !== 'processing') indexAttachment(current)
  else index(id, path, null)
  return getSpaceFile(space.id, id)!
}

function publicFile(row: Row): SpaceFile {
  const { attachment_id: _attachment, ...file } = row
  return file
}

export function getSpaceFile(spaceId: string, id: string): SpaceFile | undefined {
  const row = db().prepare(`${SELECT} WHERE f.space_id = ? AND f.id = ? AND f.deleted = 0`).get(spaceId, id) as Row | undefined
  return row && publicFile(row)
}

export function spaceFileAttachment(spaceId: string, id: string): Attachment | undefined {
  const row = db()
    .prepare('SELECT attachment_id FROM space_files WHERE space_id = ? AND id = ? AND deleted = 0')
    .get(spaceId, id) as { attachment_id: string } | undefined
  return row && findAttachment(row.attachment_id)
}

export function listSpaceFiles(spaceId: string): SpaceFile[] {
  const rows = db()
    .prepare(`${SELECT} WHERE f.space_id = ? AND f.deleted = 0 ORDER BY f.path LIMIT ${MAX_FILES_PER_SPACE}`)
    .all(spaceId) as Row[]
  return rows.map(publicFile)
}

export function deleteSpaceFile(spaceId: string, id: string): void {
  db().prepare('UPDATE space_files SET deleted = 1 WHERE space_id = ? AND id = ?').run(spaceId, id)
  db().prepare('DELETE FROM space_files_fts WHERE file_id = ?').run(id)
}

/** Lower case without tones, so "luong thang" finds "Lương tháng". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
}

export type SearchHit = { path: string; file_id: string; line: number; text: string }

/**
 * Lines of the Space's files that contain the query, ignoring case and
 * tones, in path order. Queries of three characters or more use the
 * trigram index; shorter ones scan the folder, which stays small.
 */
export function searchSpaceFiles(spaceId: string, query: string, limit = 50, folder = ''): SearchHit[] {
  const wanted = fold(query.trim())
  if (!wanted) return []
  const prefix = folder ? `${folder}/` : ''
  const candidates = (
    Array.from(wanted).length >= 3
      ? db()
          .prepare(
            `SELECT f.id, f.path, a.text FROM space_files_fts x
             JOIN space_files f ON f.id = x.file_id JOIN attachments a ON a.id = f.attachment_id
             WHERE space_files_fts MATCH ? AND f.space_id = ? AND f.deleted = 0 LIMIT 500`
          )
          .all(`"${wanted.replace(/"/g, '""')}"`, spaceId)
      : db()
          .prepare(
            `SELECT f.id, f.path, a.text FROM space_files f JOIN attachments a ON a.id = f.attachment_id
             WHERE f.space_id = ? AND f.deleted = 0 LIMIT ${MAX_FILES_PER_SPACE}`
          )
          .all(spaceId)
  ) as { id: string; path: string; text: string | null }[]
  const hits: SearchHit[] = []
  for (const file of candidates.sort((a, b) => a.path.localeCompare(b.path))) {
    if (!file.path.startsWith(prefix)) continue
    if (fold(file.path).includes(wanted)) hits.push({ path: file.path, file_id: file.id, line: 0, text: '(file name matches)' })
    const lines = (file.text ?? '').split('\n')
    lines.forEach((line, i) => {
      if (hits.length < limit && fold(line).includes(wanted)) {
        hits.push({ path: file.path, file_id: file.id, line: i + 1, text: Array.from(line.trim()).slice(0, 300).join('') })
      }
    })
    if (hits.length >= limit) break
  }
  return hits.slice(0, limit)
}

/** A Space file by its path, for the agent's read. */
export function fileByPath(spaceId: string, path: string): (SpaceFile & { text: string | null; attachment: Attachment }) | undefined {
  const row = db()
    .prepare(`${SELECT} WHERE f.space_id = ? AND f.path = ? AND f.deleted = 0`)
    .get(spaceId, path.replace(/^\/+/, '')) as Row | undefined
  if (!row) return undefined
  const attachment = findAttachment(row.attachment_id)
  if (!attachment) return undefined
  return { ...publicFile(row), text: attachment.text, attachment }
}

export { isImage }
