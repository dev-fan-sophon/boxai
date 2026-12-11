import { defineTool } from '@earendil-works/pi-durable'

import {
  importAsset,
  relayBlob,
  relayJson,
  taskStatus,
  toolModels,
  uploadAsset,
} from '../gateway.ts'
import type { ImportedAsset } from '../gateway.ts'

export type MediaAsset = {
  asset_id: number
  url: string
  name: string
  mime: string
}

const asMedia = (asset: ImportedAsset): MediaAsset => ({
  asset_id: asset.id,
  url: asset.url,
  name: asset.name,
  mime: asset.mime,
})

const promptParameters = (description: string) =>
  ({
    type: 'object',
    properties: { prompt: { type: 'string', description } },
    required: ['prompt'],
  }) as const

/**
 * Generation bills the user, so an interrupted call must not rerun on
 * recovery (`replay: unsafe`): the model sees it as interrupted and decides.
 */
export function generateImageTool(userId: number) {
  return defineTool({
    name: 'generate_image',
    description:
      'Generate an image from a text prompt: drawings, photos, posters, logos, ' +
      'or any visual the user asks you to create. The user sees the image.',
    parameters: promptParameters('A detailed visual description of the image'),
    replay: 'unsafe',
    execute: async ({ prompt }, _api, context) => {
      const signal = context.abortSignal
      const models = await toolModels(userId, signal)
      if (!models.image_model) {
        throw new Error('no image model is available for this account')
      }
      const body = await relayJson<{ data?: { url?: string; b64_json?: string }[] }>(
        userId,
        '/images/generations',
        { body: { model: models.image_model, prompt, n: 1 }, signal }
      )
      const assets: MediaAsset[] = []
      for (const item of body.data ?? []) {
        if (item.url && /^https?:\/\//.test(item.url)) {
          assets.push(
            asMedia(await importAsset(userId, { source_url: item.url, kind: 'image' }, signal))
          )
        } else if (item.b64_json) {
          const bytes = Buffer.from(item.b64_json, 'base64')
          const name = `generated-${Date.now()}.png`
          assets.push(
            asMedia(await uploadAsset(userId, new Blob([bytes], { type: 'image/png' }), name, signal))
          )
        }
      }
      if (assets.length === 0) throw new Error('image generation returned no image')
      return {
        output: [
          {
            type: 'text',
            text: `Generated ${assets.length} image(s) with ${models.image_model}; the user can see them.`,
          },
        ],
        details: { model: models.image_model, assets },
      }
    },
  })
}

const SAFE_TASK_ID = /^[A-Za-z0-9._-]{1,128}$/
const SAFE_VIDEO_PATH = /^\/v1\/videos\/[A-Za-z0-9._-]{1,128}\/content$/
const POLL_INTERVAL_MS = 5_000
const POLL_TIMEOUT_MS = 6 * 60_000

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true }
    )
  })
}

export function generateVideoTool(userId: number) {
  return defineTool({
    name: 'generate_video',
    description:
      'Generate a short video from a text prompt. It takes a few minutes; ' +
      'the tool waits for the result and the user sees the video.',
    parameters: promptParameters('A detailed description of the video'),
    replay: 'unsafe',
    execute: async ({ prompt }, api, context) => {
      const signal = context.abortSignal
      const models = await toolModels(userId, signal)
      if (!models.video_model) {
        throw new Error('no video model is available for this account')
      }
      const created = await relayJson<{
        data?: { task_id?: string; id?: string }
        task_id?: string
        id?: string
      }>(userId, '/video/generations', {
        body: { model: models.video_model, prompt, duration: 5, size: '1280x720' },
        signal,
      })
      const taskId = String(
        created.data?.task_id ?? created.data?.id ?? created.task_id ?? created.id ?? ''
      )
      if (!SAFE_TASK_ID.test(taskId) || taskId.includes('..')) {
        throw new Error('video generation returned an invalid task')
      }
      const deadline = Date.now() + POLL_TIMEOUT_MS
      while (Date.now() < deadline) {
        await sleep(POLL_INTERVAL_MS, signal)
        const status = await taskStatus(userId, taskId, signal)
        await api.details(
          { model: models.video_model, status: status.progress || status.status },
          context
        )
        if (status.status === 'FAILURE') {
          throw new Error(status.fail_reason || 'video generation failed')
        }
        if (status.status !== 'SUCCESS' || !status.video_url) continue
        if (!SAFE_VIDEO_PATH.test(status.video_url) || status.video_url.includes('..')) {
          throw new Error('video generation returned an invalid result URL')
        }
        const blob = await relayBlob(userId, status.video_url, signal)
        const asset = asMedia(
          await uploadAsset(userId, blob, `generated-${taskId}.mp4`, signal)
        )
        return {
          output: [{ type: 'text', text: 'The video is ready; the user can see it.' }],
          details: { model: models.video_model, status: 'done', assets: [asset] },
        }
      }
      throw new Error('video generation timed out')
    },
  })
}
