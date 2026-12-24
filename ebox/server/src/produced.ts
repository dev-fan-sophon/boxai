import { attachmentBytes, findAttachment, isImage } from './attachments.ts'
import { threadChat } from './chat.ts'
import { relayBlob } from './gateway.ts'
import { entriesBefore } from './runtime.ts'
import { fileByPath, spaceFileAttachment, threadHidden } from './space-files.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'
import type { Thread } from './store.ts'

/** Files that came up in a conversation: what Ebox's tools produced there, and the pictures people sent. */
export type Produced = { asset_id: number; name: string; mime: string }

/** The files tool results in one page of a conversation produced. */
export const producedIn = (page: Awaited<ReturnType<typeof entriesBefore>>): Produced[] =>
  page.flatMap((entry) => {
    const message = entry.model?.[0] as { role?: string; details?: { assets?: Produced[] } } | undefined
    return message?.role === 'toolResult' ? (message.details?.assets ?? []) : []
  })

/** Looks back through a conversation, newest page first, for a file Ebox produced there. */
export async function findProduced(thread: Thread, pages: number, wanted: (asset: Produced) => boolean): Promise<Produced | undefined> {
  for (let before = Number.MAX_SAFE_INTEGER; pages > 0; pages -= 1) {
    const page = await entriesBefore(thread, before, 50)
    if (page.length === 0) return undefined
    const found = producedIn(page).find(wanted)
    if (found) return found
    before = page[0]!.id
  }
  return undefined
}

export const producedBytes = async (thread: Pick<Thread, 'user_id'>, assetId: number, signal?: AbortSignal): Promise<Uint8Array> =>
  new Uint8Array(await (await relayBlob(thread.user_id, `/api/internal/playground/assets/${assetId}/content`, signal)).arrayBuffer())

type Sent = { id: string; name: string; mime: string }

/**
 * The picture a person means: by its name in this conversation or its path in the desk's folder, or
 * without a name the latest one, whether someone sent it or Ebox made it.
 */
export async function pictureIn(thread: Thread, name: string, signal?: AbortSignal): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  const wanted = name.trim().toLowerCase()
  const is = (item: { name: string; mime: string }) => isImage(item.mime) && (!wanted || item.name.toLowerCase() === wanted)
  const sent = async (item: Sent) => {
    const attachment = findAttachment(item.id)
    return attachment && { name: attachment.name, bytes: await attachmentBytes(attachment) }
  }
  const made = async (item: Produced) => ({ name: item.name, bytes: await producedBytes(thread, item.asset_id, signal) })
  if (wanted && thread.space_id) {
    const space = db().prepare('SELECT id, workspace_id, created_by FROM spaces WHERE id = ?').get(thread.space_id) as Pick<Space, 'id' | 'workspace_id' | 'created_by'>
    const file = fileByPath(thread.space_id, name.trim())
    const attachment = file && !threadHidden(space, thread.id, thread.user_id).has(file.path) ? spaceFileAttachment(thread.space_id, file.id) : undefined
    if (file && attachment && isImage(attachment.mime)) return { name: file.name, bytes: await attachmentBytes(attachment) }
  }
  for (let before = Number.MAX_SAFE_INTEGER, pages = 0; pages < 10; pages += 1) {
    const page = await entriesBefore(thread, before, 50)
    for (const entry of [...page].reverse()) {
      const produced = producedIn([entry]).reverse().find(is)
      if (produced) return made(produced)
      const attached = ((entry as { data?: { attachments?: Sent[] } }).data?.attachments ?? []).filter(is).at(-1)
      if (attached) return sent(attached)
    }
    if (page.length === 0) break
    before = page[0]!.id
  }
  const chatted = threadChat(thread.id).flatMap((message) => message.attachments).filter(is).at(-1)
  return chatted && sent(chatted)
}
