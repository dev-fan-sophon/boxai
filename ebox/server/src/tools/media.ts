import { randomInt } from 'node:crypto'

import { defineTool } from '@earendil-works/pi-durable'
import sharp from 'sharp'

import {
  importAsset,
  knownUser,
  relayBlob,
  relayForm,
  relayJson,
  taskStatus,
  toolModels,
  uploadAsset,
} from '../gateway.ts'
import type { ImportedAsset } from '../gateway.ts'
import { attachmentBytes, findAttachment } from '../attachments.ts'
import { confirmedValue } from '../company.ts'
import { workspaceOfSpace } from '../glossary.ts'
import { cutIdPhoto, ID_SIZES, LOGO_PLACES, placeLogo } from '../pictures.ts'
import type { IdSize, LogoPlace } from '../pictures.ts'
import { pictureIn, producedBytes } from '../produced.ts'
import { findThread } from '../store.ts'
import type { Thread } from '../store.ts'

export type MediaAsset = {
  asset_id: number
  url: string
  name: string
  mime: string
  /** When it is one of several options drawn together: its short name for people, and what was asked of the drawing. */
  label?: string
  look?: string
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

type Look = { label: string; look: string }
type ImageAnswer = { data?: { url?: string; b64_json?: string }[] }

/** More options than this are hard to choose between, and each one is paid for. */
const MAX_LOOKS = 4
const SHAPES = { square: '1024x1024', portrait: '1024x1536', landscape: '1536x1024' } as const
const LOGO_RULE = 'Do not draw any logo, emblem, or watermark. Leave the %s corner calm and empty: the real logo is placed there afterwards.'

/** The pictures in an answer as bytes; a result given as a URL is fetched by the gateway, never from this host. */
async function picturesOf(userId: number, answer: ImageAnswer, signal?: AbortSignal): Promise<Uint8Array[]> {
  const pictures = await Promise.all(
    (answer.data ?? []).map(async (item) => {
      if (item.b64_json) return new Uint8Array(Buffer.from(item.b64_json, 'base64'))
      if (!item.url || !/^https?:\/\//.test(item.url)) return undefined
      const asset = await importAsset(userId, { source_url: item.url, kind: 'image' }, signal)
      return producedBytes({ user_id: userId }, asset.id, signal)
    })
  )
  const found = pictures.filter((picture) => picture !== undefined)
  if (found.length === 0) throw new Error('image generation returned no image')
  return found
}

async function imageModel(userId: number, signal?: AbortSignal): Promise<string> {
  const { image_model } = await toolModels(userId, signal)
  if (!image_model) throw new Error('no image model is available for this account')
  return image_model
}

const keep = async (userId: number, bytes: Uint8Array, type: 'png' | 'jpg', signal?: AbortSignal) =>
  asMedia(await uploadAsset(userId, new Blob([Buffer.from(bytes)], { type: type === 'png' ? 'image/png' : 'image/jpeg' }), `generated-${Date.now()}-${randomInt(1000, 10000)}.${type}`, signal))

/** The company's confirmed logo as this conversation's team has it. */
async function logoOf(thread: Thread): Promise<Uint8Array | undefined> {
  const workspaceId = workspaceOfSpace(thread.space_id) ?? knownUser(thread.user_id)?.workspace?.id
  const value = workspaceId ? (confirmedValue(workspaceId, 'logo') as { attachment: string } | null) : null
  const attachment = value && findAttachment(value.attachment)
  return attachment ? attachmentBytes(attachment) : undefined
}

async function edited(userId: number, model: string, prompt: string, source: { name: string; bytes: Uint8Array }, signal?: AbortSignal): Promise<Uint8Array> {
  const form = new FormData()
  form.set('model', model)
  form.set('prompt', prompt)
  form.set('n', '1')
  // Phone photos carry their rotation in EXIF and can be far larger than the model reads.
  form.set('image', new Blob([Buffer.from(await sharp(source.bytes).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png().toBuffer())], { type: 'image/png' }), 'image.png')
  return (await picturesOf(userId, await relayForm<ImageAnswer>(userId, '/images/edits', form, signal), signal))[0]!
}

/**
 * Generation bills the user, so an interrupted call must not rerun on
 * recovery (`replay: unsafe`): the model sees it as interrupted and decides.
 */
export function imageTools(thread: { id: string; user_id: number }) {
  const userId = thread.user_id
  const own = () => findThread(thread.id)!
  const corner = { type: 'string', enum: [...LOGO_PLACES], description: 'Where the logo goes; top-left if not said' } as const

  const generate = defineTool({
    name: 'generate_image',
    description:
      'Generate an image from a text prompt: drawings, photos, posters, or any visual the user asks you to create. The user sees the image. ' +
      'For the company’s own material (posters, notices, social pictures) set logo: true: the real logo from the company profile is pasted on afterwards, unchanged. Never describe or draw the logo in the prompt. ' +
      'Put the exact words to show in quotes in the prompt, with the company’s real name, and use its brand colours. ' +
      'To give several options, make one call with an entry per option in looks: they are drawn at the same time, so three take as long as one. Never make them in separate calls, and do not make one first to check it.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'What the image shows and the exact words on it, in up to about 120 words; every option in looks shares it' },
        looks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Its name under the picture, 2 to 5 plain words in the language the user writes in, such as “Bold blue” or “蓝色大字版”' },
              look: { type: 'string', description: 'One short line for the drawing on what makes it look different: layout, background, mood' },
            },
            required: ['label', 'look'],
          },
          maxItems: MAX_LOOKS,
          description: 'One entry per option. Leave out for a single image',
        },
        shape: { type: 'string', enum: Object.keys(SHAPES), description: 'portrait for posters and stories, landscape for slides and covers' },
        logo: { type: 'boolean' },
        logo_corner: corner,
      },
      required: ['prompt'],
    } as const,
    replay: 'unsafe',
    execute: async (input, _api, context) => {
      const { prompt, looks, shape, logo, logo_corner } = input as { prompt: string; looks?: Look[]; shape?: keyof typeof SHAPES; logo?: boolean; logo_corner?: LogoPlace }
      const signal = context.abortSignal
      const model = await imageModel(userId, signal)
      const place = LOGO_PLACES.includes(logo_corner!) ? logo_corner! : 'top-left'
      const mark = logo ? await logoOf(own()) : undefined
      const draw = async (option?: Look) => {
        const body = {
          model,
          prompt: [prompt, option && `Look: ${option.look}`, mark && LOGO_RULE.replace('%s', place)].filter(Boolean).join('\n\n'),
          n: 1,
          // Other makers' models name their sizes differently.
          ...(shape && SHAPES[shape] && model.startsWith('gpt-image') ? { size: SHAPES[shape] } : {}),
        }
        const pictures = await picturesOf(userId, await relayJson<ImageAnswer>(userId, '/images/generations', { body, signal }), signal)
        return Promise.all(
          pictures.map(async (picture) => {
            const placed = mark ? await placeLogo(picture, mark, place) : { picture, place }
            return { place: placed.place, asset: { ...(await keep(userId, placed.picture, 'png', signal)), ...option } }
          })
        )
      }
      const wanted = (looks ?? []).map(({ label, look }) => ({ label: label.trim(), look: look.trim() })).filter(({ look }) => look).slice(0, MAX_LOOKS)
      const drawn = await Promise.allSettled(wanted.length > 0 ? wanted.map((option) => draw(option)) : [draw()])
      const made = drawn.flatMap((one) => (one.status === 'fulfilled' ? one.value : []))
      const failures = drawn.filter((one) => one.status === 'rejected')
      // The pictures that worked are paid for and shown, whatever happened to the others.
      if (made.length === 0) throw failures[0]!.reason
      const assets = made.map((one) => one.asset)
      const which = wanted.length > 0 ? ` In order: ${assets.map((asset) => asset.label).join(' | ')}.` : ''
      const missing = failures.length > 0 ? ` ${failures.length} more could not be made; tell the user, and do not retry unless they ask.` : ''
      const about = mark ? ` The company’s logo is at: ${made.map((one) => one.place).join(', ')}.` : logo ? ' No logo is on file, so none was added; an admin adds it to the company profile.' : ''
      return { output: [{ type: 'text', text: `Generated ${assets.length} image(s) with ${model}; the user can see them.${which}${missing}${about}` }], details: { model, assets } }
    },
  })

  const edit = defineTool({
    name: 'edit_image',
    description:
      'Change a picture the user sent or you made, such as a new background, other words, or a different season; the original stays. Name it as it appears in the conversation or by its path in the folder; without a name it takes the latest picture. For ID photos use id_photo instead.',
    parameters: {
      type: 'object',
      properties: { prompt: { type: 'string', description: 'What to change, and what must stay as it is' }, image: { type: 'string', description: 'The picture’s file name or folder path' }, logo: { type: 'boolean', description: 'Paste the real company logo on the result' }, logo_corner: corner },
      required: ['prompt'],
    } as const,
    replay: 'unsafe',
    execute: async (input, _api, context) => {
      const { prompt, image, logo, logo_corner } = input as { prompt: string; image?: string; logo?: boolean; logo_corner?: LogoPlace }
      const signal = context.abortSignal
      const source = await pictureIn(own(), image ?? '', signal)
      if (!source) return { output: [{ type: 'text', text: 'No such picture in this conversation or the folder. Ask the user to attach it.' }], isError: true }
      const model = await imageModel(userId, signal)
      const place = LOGO_PLACES.includes(logo_corner!) ? logo_corner! : 'top-left'
      const mark = logo ? await logoOf(own()) : undefined
      const picture = await edited(userId, model, mark ? `${prompt}\n\n${LOGO_RULE.replace('%s', place)}` : prompt, source, signal)
      const asset = await keep(userId, mark ? (await placeLogo(picture, mark, place)).picture : picture, 'png', signal)
      return { output: [{ type: 'text', text: `Edited ${JSON.stringify(source.name)} with ${model}; the user can see the new picture.${logo && !mark ? ' No logo is on file, so none was added.' : ''}` }], details: { model, assets: [asset] } }
    },
  })

  const idPhoto = defineTool({
    name: 'id_photo',
    description:
      'Make an ID photo from a portrait the user attached: a plain background, even light, and the printed size at 600 dpi. The face is never retouched, because permit and visa offices refuse altered photos; decline requests to change features, skin, hair, or age.',
    parameters: {
      type: 'object',
      properties: {
        image: { type: 'string', description: 'The portrait’s file name; the latest picture without it' },
        size: { type: 'string', enum: Object.keys(ID_SIZES), description: 'Printed size in cm: 3x4 for employee files, 4x6 for work permits and visas' },
        background: { type: 'string', enum: ['white', 'blue'], description: 'white unless they ask for blue' },
      },
      required: ['size'],
    } as const,
    replay: 'unsafe',
    execute: async (input, _api, context) => {
      const { image, size, background } = input as { image?: string; size: IdSize; background?: 'white' | 'blue' }
      const signal = context.abortSignal
      if (!(size in ID_SIZES)) return { output: [{ type: 'text', text: `size is one of ${Object.keys(ID_SIZES).join(', ')}` }], isError: true }
      const source = await pictureIn(own(), image ?? '', signal)
      if (!source) return { output: [{ type: 'text', text: 'No portrait in this conversation. Ask the user to attach one, facing the camera.' }], isError: true }
      const model = await imageModel(userId, signal)
      const prompt = `Turn this portrait into an ID photo. Replace only the background with plain solid ${background === 'blue' ? 'light blue (#4a90d9)' : 'white (#ffffff)'}, even out the light, and frame the head and shoulders centred, facing the camera, with a little space above the hair. Keep the person exactly as they are: the same face, features, expression, skin, marks, hair, glasses, age, and clothes. Do not beautify, retouch, or reshape anything.`
      const asset = await keep(userId, await cutIdPhoto(await edited(userId, model, prompt, source, signal), size), 'jpg', signal)
      return { output: [{ type: 'text', text: `Made a ${size} cm ID photo from ${JSON.stringify(source.name)}; the user can see it. Ask them to compare the face with the original before they submit it: the background was redrawn by a model.` }], details: { model, assets: [asset] } }
    },
  })

  return [generate, edit, idPhoto]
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
