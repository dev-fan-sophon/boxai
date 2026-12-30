import { findAttachment, shareWithThread } from './attachments.ts'
import type { GatewayUser } from './gateway.ts'
import { boxOf } from './box.ts'
import { producedBytes, producedIn } from './produced.ts'
import type { Produced } from './produced.ts'
import { closeThread, entriesBefore } from './runtime.ts'
import { keepAttachment, keepProduced } from './space-files.ts'
import { canWrite, listSpaces, SpaceProblem } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, db, findThread } from './store.ts'
import type { Thread } from './store.ts'

/**
 * Moving a private conversation to the desk it belongs to, with the files sent in it and the ones Ebox
 * made. Others may read it there, so Ebox only proposes the desk; its owner sees who will be able to read
 * it and moves it themselves.
 */

let ready = false
function store() {
  const database = db()
  if (!ready) {
    database.exec(`CREATE TABLE IF NOT EXISTS proposed_filings (
      thread_id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`)
    ready = true
  }
  return database
}

type Papers = { sent: string[]; made: Produced[]; names: string[] }

async function papersOf(thread: Thread): Promise<Papers> {
  const sent = new Set<string>()
  const made = new Map<number, Produced>()
  for (let before = Number.MAX_SAFE_INTEGER; ; ) {
    const page = await entriesBefore(thread, before, 100)
    if (page.length === 0) break
    for (const entry of page) for (const item of (entry.data as { attachments?: { id: string }[] } | undefined)?.attachments ?? []) sent.add(item.id)
    for (const item of producedIn(page)) made.set(item.asset_id, item)
    before = page[0]!.id
  }
  const kept = [...sent].map((id) => findAttachment(id)).filter((file) => file && file.withdrawn_at === null)
  return { sent: kept.map((file) => file!.id), made: [...made.values()], names: [...kept.map((file) => file!.name), ...[...made.values()].map((item) => item.name)] }
}

export type FilingView = { space: { id: string; name: string }; files: string[]; /** Whether everyone on the desk reads it, or only its own people and the managers. */ readers: 'desk' | 'own'; restricted: boolean }

/** The desks a private conversation can go to. */
export const filingDesks = (user: GatewayUser): Space[] => listSpaces(user).filter((space) => canWrite(user, space))

const deskFor = (user: GatewayUser, spaceId: string): Space => {
  const space = filingDesks(user).find((item) => item.id === spaceId)
  if (!space) throw new SpaceProblem('no such desk, or you cannot write on it', 404)
  return space
}

/** What moving there would mean, for the card its owner confirms. */
export async function filingView(user: GatewayUser, thread: Thread, spaceId: string): Promise<FilingView> {
  const space = deskFor(user, spaceId)
  return { space: { id: space.id, name: space.name }, files: (await papersOf(thread)).names, readers: boxOf(space.id).definition.privacy === 'own' ? 'own' : 'desk', restricted: space.visibility !== 'workspace' }
}

export function proposeFiling(user: GatewayUser, thread: Pick<Thread, 'id' | 'space_id'>, spaceId: string): Space {
  if (thread.space_id) throw new SpaceProblem('this conversation is already on a desk', 409)
  const space = deskFor(user, spaceId)
  store().prepare('INSERT OR REPLACE INTO proposed_filings (thread_id, space_id, created_at) VALUES (?, ?, ?)').run(thread.id, space.id, Date.now())
  return space
}

export const proposedFiling = (threadId: string): string | null => (store().prepare('SELECT space_id FROM proposed_filings WHERE thread_id = ?').get(threadId) as { space_id: string } | undefined)?.space_id ?? null
export const dropFiling = (threadId: string): void => void store().prepare('DELETE FROM proposed_filings WHERE thread_id = ?').run(threadId)

const moving = new Set<string>()

export async function fileThread(user: GatewayUser, thread: Thread, spaceId: string): Promise<Thread> {
  if (thread.space_id || thread.user_id !== user.id) throw new SpaceProblem('this conversation is already on a desk', 409)
  if (thread.status === 'running' || moving.has(thread.id)) throw new SpaceProblem('Ebox is still working in this conversation; move it when it is done', 409)
  const space = deskFor(user, spaceId)
  moving.add(thread.id)
  try {
    const papers = await papersOf(thread)
    // Everything is fetched before anything is stored, so a failed download leaves the conversation as it was.
    const made = await Promise.all(papers.made.map(async (item) => new File([new Uint8Array(await producedBytes(thread, item.asset_id))], item.name, { type: item.mime })))
    for (const id of papers.sent) keepAttachment(user, space, thread.id, findAttachment(id)!)
    shareWithThread(thread.id, papers.sent)
    for (const file of made) await keepProduced(user, space, thread.id, file)
    if (findThread(thread.id)?.status === 'running') throw new SpaceProblem('Ebox is still working in this conversation; move it when it is done', 409)
    // The conversation opens again with the desk's goal and tools.
    await closeThread(thread)
    db().prepare('UPDATE threads SET space_id = ?, updated_at = ? WHERE id = ? AND space_id IS NULL').run(space.id, Date.now(), thread.id)
    addParticipant(thread.id, user.id, user.username)
    dropFiling(thread.id)
    return findThread(thread.id)!
  } finally {
    moving.delete(thread.id)
  }
}
