import { findAttachment, markWithdrawn, shareWithThread, threadsOf } from './attachments.ts'
import type { Attachment, WithdrawnFile } from './attachments.ts'
import { BoxProblem, clearFile, tasksHolding } from './box.ts'
import { threadChat } from './chat.ts'
import type { GatewayUser } from './gateway.ts'
import { entriesBefore, redact } from './runtime.ts'
import { forgetFile } from './search.ts'
import { filesOfAttachment, removeAttachment, retireAttachment } from './space-files.ts'
import { canManage, getSpace } from './spaces.ts'
import { findThread } from './store.ts'
import type { Thread } from './store.ts'

/**
 * Taking back a file someone sent by mistake. It leaves the desk's folder, the fields that held it, and
 * what the model reads of every conversation it was sent in. A file a decision already rested on is part
 * of that record: it is only voided, which keeps it readable for people and unused by Ebox.
 */

type Sent = { id: string; name: string }

/** The files sent in a conversation, newest first. */
async function sentIn(thread: Thread): Promise<Sent[]> {
  const found: Sent[] = threadChat(thread.id).flatMap((message) => message.attachments)
  for (let before = Number.MAX_SAFE_INTEGER; ; ) {
    const page = await entriesBefore(thread, before, 100)
    if (page.length === 0) break
    for (const entry of [...page].reverse()) found.push(...((entry.data as { attachments?: Sent[] } | undefined)?.attachments ?? []))
    before = page[0]!.id
  }
  return found
}

/** Whether `user` may take a file back: whoever sent it, or on a desk its managers. */
function mayWithdraw(user: GatewayUser, thread: Thread, attachment: Attachment): boolean {
  if (attachment.user_id === user.id) return true
  return thread.space_id !== null && canManage(user, getSpace(user, thread.space_id))
}

export async function withdrawFile(user: GatewayUser, thread: Thread, wanted: { id?: string; name?: string }): Promise<WithdrawnFile> {
  const sent = (await sentIn(thread)).filter((file) => file.id === wanted.id || (wanted.name !== undefined && file.name === wanted.name))
  const attachment = sent.map((file) => findAttachment(file.id)).find((file) => file && file.withdrawn_at === null)
  if (!attachment) throw new BoxProblem(sent.length > 0 ? 'this file was already taken back' : 'no such file was sent in this conversation', sent.length > 0 ? 409 : 404)
  if (!mayWithdraw(user, thread, attachment)) throw new BoxProblem('only who sent this file, or a manager of the desk, can take it back', 403)

  const files = filesOfAttachment(attachment.id).map((file) => file.id)
  const holding = tasksHolding(files)
  // Any step a person took on a matter holding the file may have rested on it.
  const voided = holding.some((item) => item.decided)
  if (voided) retireAttachment(attachment.id)
  else removeAttachment(attachment.id)
  for (const { task } of holding) clearFile(task, files, attachment.name, { id: user.id, name: user.username }, voided)
  markWithdrawn(attachment.id, user.username, voided)
  shareWithThread(thread.id, [attachment.id])
  for (const id of threadsOf(attachment.id)) {
    const other = findThread(id)
    if (!other) continue
    forgetFile(id, attachment.name)
    await redact(other, attachment, user.username)
  }
  return { id: attachment.id, name: attachment.name, by: user.username, at: Date.now(), voided }
}
