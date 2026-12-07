import { tool } from 'ai'
import { z } from 'zod'

import { config } from '../config'
import {
  billedRelayFetch,
  gatewayFailureMessage,
  taskStatus,
  uploadAsset,
} from '../gateway/client'
import type { ImportedAsset } from '../gateway/client'
import type { ToolContext } from './index'
import { resolveToolModels } from './tool-models'

const POLL_INTERVAL_MS = 5_000
const POLL_TIMEOUT_MS = 6 * 60_000
const DEFAULT_VIDEO_DURATION_SECONDS = 5
const DEFAULT_VIDEO_SIZE = '1280x720'

export function videoGenerationRequest(
  model: string,
  group: string,
  prompt: string
): Record<string, unknown> {
  return {
    model,
    group,
    prompt,
    duration: DEFAULT_VIDEO_DURATION_SECONDS,
    size: DEFAULT_VIDEO_SIZE,
  }
}

export function waitForVideoPoll(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const onAbort = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(signal?.reason ?? new Error('video generation was cancelled'))
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, POLL_INTERVAL_MS)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
  })
}

const SAFE_TASK_ID = /^[A-Za-z0-9._-]{1,128}$/
const SAFE_VIDEO_URL = /^\/v1\/videos\/[A-Za-z0-9._-]{1,128}\/content$/

function isSafeTaskId(taskId: string): boolean {
  return SAFE_TASK_ID.test(taskId) && !taskId.includes('..')
}

export async function persistGeneratedVideo(
  context: ToolContext,
  taskId: string,
  videoUrl: string,
  signal?: AbortSignal
): Promise<ImportedAsset> {
  if (!isSafeTaskId(taskId)) {
    throw new Error('video generation returned an invalid task id')
  }
  if (!SAFE_VIDEO_URL.test(videoUrl) || videoUrl.includes('..')) {
    throw new Error('video generation returned an invalid result URL')
  }
  const targetUrl = new URL(videoUrl, config.gatewayBaseUrl)
  const baseUrl = new URL(config.gatewayBaseUrl)
  if (targetUrl.origin !== baseUrl.origin) {
    throw new Error('video generation returned an invalid result URL')
  }
  const videoResponse = await billedRelayFetch(context.userId, context.group)(
    targetUrl.toString(),
    { signal }
  )
  if (!videoResponse.ok) {
    const failure = await videoResponse.json().catch(() => null)
    throw new Error(
      gatewayFailureMessage(failure) ||
        'generated video could not be downloaded'
    )
  }
  return uploadAsset(
    context.userId,
    await videoResponse.blob(),
    `generated-${taskId}.mp4`,
    signal
  )
}

export function generateVideoTool(context: ToolContext) {
  return tool({
    description:
      'Generate a short video from a text prompt. Video generation takes a ' +
      'few minutes; the tool waits for the result.',
    inputSchema: z.object({
      prompt: z
        .string()
        .min(1)
        .max(4000)
        .describe('A detailed description of the video to generate'),
    }),
    execute: async ({ prompt }, options) => {
      const signal = options?.abortSignal
      const models = await resolveToolModels(context, signal)
      if (!models.video_model) {
        throw new Error('no video model is available for this group')
      }
      const response = await billedRelayFetch(context.userId, context.group)(
        `${config.gatewayBaseUrl}/pg/video/generations`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            videoGenerationRequest(models.video_model, context.group, prompt)
          ),
          signal,
        }
      )
      if (!response.ok) {
        const failure = await response.json().catch(() => null)
        throw new Error(
          gatewayFailureMessage(failure) || 'video generation failed'
        )
      }
      const body = (await response.json()) as {
        data?: { task_id?: string; id?: string }
        task_id?: string
        id?: string
      }
      const taskId = String(
        body.data?.task_id ?? body.data?.id ?? body.task_id ?? body.id ?? ''
      )
      if (!isSafeTaskId(taskId)) {
        throw new Error('video generation returned an invalid task')
      }

      const deadline = Date.now() + POLL_TIMEOUT_MS
      while (Date.now() < deadline) {
        await waitForVideoPoll(signal)
        const status = await taskStatus(context.userId, taskId, signal)
        if (status.status === 'SUCCESS' && status.video_url) {
          const asset = await persistGeneratedVideo(
            context,
            taskId,
            status.video_url,
            signal
          )
          return {
            model: models.video_model,
            task_id: taskId,
            asset_id: asset.id,
            video_url: asset.url,
          }
        }
        if (status.status === 'FAILURE') {
          throw new Error(status.fail_reason || 'video generation failed')
        }
      }
      throw new Error('video generation timed out')
    },
  })
}
