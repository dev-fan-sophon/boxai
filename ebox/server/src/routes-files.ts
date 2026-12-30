import { Hono } from 'hono'
import type { Context } from 'hono'

import { attachmentBytes } from './attachments.ts'
import type { Attachment } from './attachments.ts'
import type { AuthEnv } from './auth.ts'
import { decideEdit, findEdit } from './file-edits.ts'
import { dropFiling, fileThread, filingDesks, filingView, proposedFiling } from './filing.ts'
import type { GatewayUser } from './gateway.ts'
import { canEdit, previewOf } from './office-files.ts'
import type { Preview } from './office-files.ts'
import { findProduced, producedBytes } from './produced.ts'
import { listSpaceFiles, readable, spaceFileAttachment } from './space-files.ts'
import type { Reader, SpaceFile } from './space-files.ts'
import { canManage, canWrite, getSpace, listSpaces, SpaceProblem } from './spaces.ts'
import type { Space } from './spaces.ts'
import type { Thread } from './store.ts'

/**
 * Files wherever people meet them: every desk's in one list, what one looks like in the page, the changes
 * Ebox prepared for one, and moving a private conversation with its files to a desk.
 */

type Access = {
  visibleThread: (user: GatewayUser, id: string) => Thread | undefined
  visibleFile: (user: GatewayUser, space: Space, fileId: string) => SpaceFile | undefined
  readerFor: (user: GatewayUser, space: Space) => Reader
  readableAttachment: (c: Context<AuthEnv>, id: string) => Promise<Attachment | undefined>
}

export function fileRoutes({ visibleThread, visibleFile, readerFor, readableAttachment }: Access) {
  const routes = new Hono<AuthEnv>()
  const missing = (c: Context<AuthEnv>) => c.json({ success: false, message: 'file not found' }, 404)
  const fail = (c: Context<AuthEnv>, error: unknown) => {
    if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
    throw error
  }
  const show = async (name: string, attachment: Attachment): Promise<Preview> => {
    const file = { name, mime: attachment.mime, text: attachment.text }
    // Pictures and PDFs are shown from their own address; only the rest is read here.
    const direct = previewOf({ ...file, text: null }, () => new Uint8Array())
    if (direct.kind === 'image' || direct.kind === 'pdf') return direct
    const bytes = await attachmentBytes(attachment)
    return previewOf(file, () => bytes)
  }

  routes.get('/files', (c) => {
    const user = c.get('user')
    const data = listSpaces(user)
      .flatMap((space) => {
        const reader = readerFor(user, space)
        const manages = canManage(user, space)
        return listSpaceFiles(space.id)
          .filter((file) => readable(file, reader))
          .map((file) => ({ ...file, space: { id: space.id, name: space.name }, can_write: canWrite(user, space), can_manage: manages }))
      })
      .sort((a, b) => b.created_at - a.created_at)
    return c.json({ success: true, data })
  })

  routes.get('/spaces/:id/files/:fileId/preview', async (c) => {
    try {
      const space = getSpace(c.get('user'), c.req.param('id'))
      const file = visibleFile(c.get('user'), space, c.req.param('fileId'))
      const attachment = file && spaceFileAttachment(space.id, file.id)
      if (!file || !attachment) return missing(c)
      return c.json({ success: true, data: { ...(await show(file.path, attachment)), can_edit: canEdit(file.path) && canWrite(c.get('user'), space) } })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.get('/uploads/:id/preview', async (c) => {
    const attachment = await readableAttachment(c, c.req.param('id'))
    return attachment ? c.json({ success: true, data: await show(attachment.name, attachment) }) : missing(c)
  })

  routes.get('/threads/:id/assets/:assetId/preview', async (c) => {
    const thread = visibleThread(c.get('user'), c.req.param('id'))
    const asset = thread && (await findProduced(thread, 40, (item) => item.asset_id === Number(c.req.param('assetId'))))
    if (!thread || !asset) return missing(c)
    const file = { name: asset.name, mime: asset.mime, text: null }
    const direct = previewOf(file, () => new Uint8Array())
    if (direct.kind === 'image' || direct.kind === 'pdf') return c.json({ success: true, data: direct })
    const bytes = await producedBytes(thread, asset.asset_id)
    return c.json({ success: true, data: previewOf(file, () => bytes) })
  })

  /** Changes Ebox prepared, for whoever may see the file they are for. */
  routes.get('/spaces/:id/edits/:editId', (c) => {
    try {
      const space = getSpace(c.get('user'), c.req.param('id'))
      const edit = findEdit(space.id, c.req.param('editId'))
      if (!edit?.file_id || !visibleFile(c.get('user'), space, edit.file_id)) return missing(c)
      return c.json({ success: true, data: { ...edit, can_decide: canWrite(c.get('user'), space) } })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.post('/spaces/:id/edits/:editId', async (c) => {
    try {
      const user = c.get('user')
      const space = getSpace(user, c.req.param('id'))
      if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
      const edit = findEdit(space.id, c.req.param('editId'))
      if (!edit?.file_id || !visibleFile(user, space, edit.file_id)) return missing(c)
      const body = ((await c.req.json().catch(() => null)) ?? {}) as { save?: unknown }
      const decided = await decideEdit(user, space, edit.id, body.save === true)
      return c.json({ success: true, data: { ...decided.edit, can_decide: true } })
    } catch (error) {
      return fail(c, error)
    }
  })

  /** The desk a private conversation would go to: the one Ebox proposed, or the one asked about. */
  routes.get('/threads/:id/filing', async (c) => {
    const user = c.get('user')
    const thread = visibleThread(user, c.req.param('id'))
    if (!thread || thread.space_id) return c.json({ success: false, message: 'thread not found' }, 404)
    try {
      const wanted = c.req.query('space') ?? proposedFiling(thread.id)
      const desks = filingDesks(user).map((space) => ({ id: space.id, name: space.name }))
      const view = wanted && desks.some((desk) => desk.id === wanted) ? await filingView(user, thread, wanted) : null
      return c.json({ success: true, data: { desks, view } })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.post('/threads/:id/filing', async (c) => {
    const user = c.get('user')
    const thread = visibleThread(user, c.req.param('id'))
    if (!thread || thread.space_id) return c.json({ success: false, message: 'thread not found' }, 404)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { space_id?: unknown }
    try {
      await fileThread(user, thread, String(body.space_id ?? ''))
      return c.json({ success: true })
    } catch (error) {
      return fail(c, error)
    }
  })

  routes.delete('/threads/:id/filing', (c) => {
    const thread = visibleThread(c.get('user'), c.req.param('id'))
    if (!thread) return c.json({ success: false, message: 'thread not found' }, 404)
    dropFiling(thread.id)
    return c.json({ success: true })
  })

  return routes
}
