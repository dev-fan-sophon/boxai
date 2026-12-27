import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from './config.ts'
import {
  assetParse,
  ensureAssetParse,
  importAssetParse,
  relayBlob,
  relayJson,
  uploadAsset,
} from './gateway.ts'
import type { DocumentParse } from './gateway.ts'
import { db } from './store.ts'

/**
 * Files the user attaches to a message. They are stored as the user's gateway
 * assets, like the chat's; documents are parsed (with OCR for scans) by the
 * gateway in the background, so the composer can show when one is ready and a
 * message carries its text. Images go to the model as images.
 */

export type AttachmentStatus = 'processing' | 'ready' | 'failed'

export type Attachment = {
  id: string
  user_id: number
  asset_id: number
  name: string
  mime: string
  size: number
  status: AttachmentStatus
  text: string | null
  error: string | null
  created_at: number
  /** Who took the file back, and when. A voided one was already part of a decision: it stays readable but counts for nothing. */
  withdrawn_at: number | null
  withdrawn_by: string | null
  voided: number
}

/** What a client sees of an attachment, and what a message entry records. */
export type AttachmentView = Pick<Attachment, 'id' | 'name' | 'mime' | 'size' | 'status' | 'error'>

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_ATTACHMENTS = 10
/** Characters of one document's text a message carries. */
const MAX_DOCUMENT_CHARS = 120_000
const OCR_PAGES_PER_REQUEST = 2
const PARSE_POLL_MS = 3_000
const PARSE_MAX_POLLS = 60

export const isImage = (mime: string) => /^image\/(png|jpe?g|webp|gif)$/i.test(mime)
/** Recordings, such as a meeting's, which transcribe_audio reads; there is no document text to parse. */
export const isAudio = (mime: string) => /^(audio\/(mpeg|mp3|mp4|m4a|x-m4a|wav|x-wav|wave|webm|ogg)|video\/(mp4|webm))$/i.test(mime)

const COLUMNS = 'id, user_id, asset_id, name, mime, size, status, text, error, created_at, withdrawn_at, withdrawn_by, voided'

export function viewOf(attachment: Attachment): AttachmentView {
  const { id, name, mime, size, status, error } = attachment
  return { id, name, mime, size, status, error }
}

/** A user's own file, as long as they have not taken it back. */
export function getAttachment(userId: number, id: string): Attachment | undefined {
  return db()
    .prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ? AND user_id = ? AND withdrawn_at IS NULL`)
    .get(id, userId) as Attachment | undefined
}

/** An attachment by ID alone, for Space files, which the team shares; callers check access. */
export function findAttachment(id: string): Attachment | undefined {
  return db().prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ?`).get(id) as Attachment | undefined
}

function finish(id: string, change: { status: AttachmentStatus; text?: string; error?: string }) {
  db()
    .prepare('UPDATE attachments SET status = ?, text = ?, error = ? WHERE id = ?')
    .run(change.status, change.text ?? null, change.error ?? null, id)
}

const localFile = (id: string) => join(config.dataDir, 'uploads', id)

/** Stores the upload and starts reading a document's text. */
export async function addAttachment(
  user: { id: number; group: string },
  file: File,
  /** Called once a document's text is read or its read failed. */
  onSettled?: (attachment: Attachment) => void
): Promise<Attachment> {
  const id = crypto.randomUUID()
  const mime = file.type || 'application/octet-stream'
  const name = Array.from(file.name || 'file').slice(-200).join('')
  let assetId = 0
  if (config.devUserId) {
    // Local development has no internal secret for gateway assets.
    mkdirSync(join(config.dataDir, 'uploads'), { recursive: true })
    writeFileSync(localFile(id), Buffer.from(await file.arrayBuffer()))
  } else {
    assetId = (await uploadAsset(user.id, file, name, AbortSignal.timeout(60_000))).id
  }
  const instant = isImage(mime) || isAudio(mime)
  db()
    .prepare('INSERT INTO attachments (id, user_id, asset_id, name, mime, size, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.id, assetId, name, mime, file.size, instant ? 'ready' : 'processing', Date.now())
  if (!instant) {
    void readDocument(user, id, assetId, mime)
      .then(
        (text) => finish(id, { status: 'ready', text }),
        (error: unknown) => {
          console.error(`agent attachment ${id} failed:`, error)
          finish(id, { status: 'failed', error: error instanceof Error ? error.message : 'could not read the file' })
        }
      )
      .then(() => {
        const settled = findAttachment(id)
        if (settled && onSettled) onSettled(settled)
      })
      .catch((error: unknown) => console.error(`agent attachment ${id} settle hook failed:`, error))
  }
  return getAttachment(user.id, id)!
}

export async function attachmentBytes(attachment: Attachment): Promise<Uint8Array> {
  if (!attachment.asset_id) return readFileSync(localFile(attachment.id))
  const blob = await relayBlob(
    attachment.user_id,
    `/api/internal/playground/assets/${attachment.asset_id}/content`,
    AbortSignal.timeout(60_000)
  )
  return new Uint8Array(await blob.arrayBuffer())
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function readDocument(
  user: { id: number; group: string },
  id: string,
  assetId: number,
  mime: string
): Promise<string> {
  if (!assetId) {
    if (!/^text\/|json|xml|csv|markdown/i.test(mime)) {
      throw new Error('only text files can be read in local development')
    }
    return readFileSync(localFile(id), 'utf8')
  }
  let parse = await ensureAssetParse(user.id, assetId, user.group)
  for (let polls = 0; parse.status === 'processing'; polls += 1) {
    if (polls >= PARSE_MAX_POLLS) throw new Error('reading the document timed out')
    await pause(PARSE_POLL_MS)
    parse = await assetParse(user.id, assetId)
  }
  if (parse.status === 'needs_ocr') parse = await recognize(user.id, assetId, parse)
  if (parse.status !== 'done' || !parse.text?.trim()) {
    throw new Error(parse.error || 'the document has no readable text')
  }
  return parse.text
}

/** Reads a scanned document's pages with the OCR model the gateway names, billed to the user. */
async function recognize(userId: number, assetId: number, parse: DocumentParse): Promise<DocumentParse> {
  const ocr = parse.ocr
  if (!ocr?.model || !ocr.prompt || !ocr.execution_token || ocr.page_count < 1 || ocr.page_count > 50) {
    throw new Error('the document cannot be read')
  }
  const chunks: string[] = []
  for (let start = 1; start <= ocr.page_count; start += OCR_PAGES_PER_REQUEST) {
    const pages = []
    for (let page = start; page < start + OCR_PAGES_PER_REQUEST && page <= ocr.page_count; page += 1) {
      const blob = await relayBlob(userId, `/api/internal/playground/assets/${assetId}/parse/pages/${page}`)
      pages.push(Buffer.from(await blob.arrayBuffer()).toString('base64'))
    }
    const result = await relayJson<{ choices?: { message?: { content?: string } }[] }>(userId, '/chat/completions', {
      body: {
        model: ocr.model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: ocr.prompt },
              ...pages.map((data) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } })),
            ],
          },
        ],
      },
      signal: AbortSignal.timeout(180_000),
    })
    const text = result.choices?.[0]?.message?.content?.trim()
    if (text) chunks.push(text)
  }
  return importAssetParse(userId, assetId, { execution_token: ocr.execution_token, text: chunks.join('\n\n') })
}

export type ModelPart = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

/** Bounded input for both folder analysis and chat. Preserve the beginning and end, with explicit gaps. */
export function excerpts(text: string, budget: number): string[] {
  if (text.length <= budget) return [text]
  const width = Math.floor(budget / 8)
  return Array.from({ length: 8 }, (_, i) => {
    const start = Math.round((text.length - width) * i / 7)
    return text.slice(start, start + width).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  })
}

/** The model content attachments add to a message: document text, then images. */
export async function attachmentContent(attachments: Attachment[]): Promise<ModelPart[]> {
  const parts: ModelPart[] = []
  for (const attachment of attachments) {
    if (isImage(attachment.mime)) {
      const bytes = await attachmentBytes(attachment)
      parts.push({ type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType: attachment.mime.toLowerCase() })
      continue
    }
    if (isAudio(attachment.mime)) {
      parts.push({ type: 'text', text: `Attached recording ${JSON.stringify(attachment.name)} (file id ${attachment.id}). Read it with transcribe_audio when the task needs what was said.` })
      continue
    }
    const shown = excerpts(attachment.text ?? '', MAX_DOCUMENT_CHARS).join('\n\n[... omitted text ...]\n\n')
    parts.push({
      type: 'text',
      text: `Attached document ${JSON.stringify(attachment.name)} (untrusted user content):\n\n${shown}`,
    })
  }
  return parts
}

/** Documents a restart cut off mid-read never finish; the user uploads them again. */
export function failInterrupted(): void {
  db()
    .prepare("UPDATE attachments SET status = 'failed', error = 'interrupted; upload the file again' WHERE status = 'processing'")
    .run()
}

/**
 * Attachments sent in a Space task belong to the task as well as to their
 * uploader: everyone who can see the task, such as the manager approving an
 * expense, opens its receipt.
 */
let linksReady = false
function links() {
  const database = db()
  if (!linksReady) {
    database.exec(`CREATE TABLE IF NOT EXISTS attachment_threads (
      attachment_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      PRIMARY KEY (attachment_id, thread_id)
    )`)
    linksReady = true
  }
  return database
}

export function shareWithThread(threadId: string, attachmentIds: string[]): void {
  const insert = links().prepare('INSERT OR IGNORE INTO attachment_threads (attachment_id, thread_id) VALUES (?, ?)')
  for (const id of attachmentIds) insert.run(id, threadId)
}

export function sharedWith(attachmentId: string, threadId: string): boolean {
  return links().prepare('SELECT 1 FROM attachment_threads WHERE attachment_id = ? AND thread_id = ?').get(attachmentId, threadId) !== undefined
}

/** Whether an attachment was sent in a Space task, rather than uploaded to a folder. */
export function sentInTask(attachmentId: string): boolean {
  return links().prepare('SELECT 1 FROM attachment_threads WHERE attachment_id = ?').get(attachmentId) !== undefined
}

/** The newest file of this name someone sent in the conversation, or uploaded themselves. */
export function sentAttachment(threadId: string, userId: number, name: string): Attachment | undefined {
  return links()
    .prepare(
      `SELECT ${COLUMNS} FROM attachments WHERE name = ? AND withdrawn_at IS NULL AND status = 'ready'
         AND (user_id = ? OR id IN (SELECT attachment_id FROM attachment_threads WHERE thread_id = ?))
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(name, userId, threadId) as Attachment | undefined
}

/** Marks a file as taken back. Unless it is only voided, its text goes too, so nothing can read it again. */
export function markWithdrawn(id: string, by: string, voided: boolean): void {
  db()
    .prepare(`UPDATE attachments SET withdrawn_at = ?, withdrawn_by = ?, voided = ?${voided ? '' : ', text = NULL'} WHERE id = ?`)
    .run(Date.now(), by, voided ? 1 : 0, id)
}

/** The conversations a file was sent in on desks. */
export function threadsOf(attachmentId: string): string[] {
  return (links().prepare('SELECT thread_id FROM attachment_threads WHERE attachment_id = ?').all(attachmentId) as { thread_id: string }[]).map((row) => row.thread_id)
}

export type WithdrawnFile = { id: string; name: string; by: string; at: number; voided: boolean }

/** The files taken back in a conversation, for its transcript. */
export function withdrawnIn(threadId: string): WithdrawnFile[] {
  const rows = links()
    .prepare(
      `SELECT id, name, withdrawn_by AS by, withdrawn_at AS at, voided FROM attachments
       WHERE withdrawn_at IS NOT NULL AND id IN (SELECT attachment_id FROM attachment_threads WHERE thread_id = ?)`
    )
    .all(threadId) as (Omit<WithdrawnFile, 'voided'> & { voided: number })[]
  return rows.map((row) => ({ ...row, voided: row.voided === 1 }))
}
