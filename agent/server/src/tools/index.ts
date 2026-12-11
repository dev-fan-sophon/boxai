import { createRegistry, defineExtension } from '@earendil-works/pi-durable'

import { config } from '../config.ts'
import { generateDocumentTool } from './document.ts'
import { generateImageTool, generateVideoTool } from './media.ts'
import { webSearchTool } from './web-search.ts'

/**
 * Chat mode's tools: platform capabilities only, no shell and no files on a
 * machine. The registry is built per conversation so every tool is bound to
 * the user the conversation belongs to.
 */
export function chatRegistry(userId: number) {
  const registry = createRegistry()
  const tools = config.devUserId
    ? [webSearchTool()]
    : [
        webSearchTool(),
        generateImageTool(userId),
        generateVideoTool(userId),
        generateDocumentTool(userId),
      ]
  registry.install(defineExtension({ name: 'boxai', tools }))
  return registry
}

export const INSTRUCTIONS = `You are BoxAI Agent, a capable assistant that finishes tasks for the user.

- Reply in the language the user writes in. Vietnamese users are the most common.
- Work in steps: plan briefly, call tools when they help, and check results before answering.
- Use web_search for anything current or factual you are unsure about, and cite the source links you used.
- Use generate_image, generate_video, and generate_document when the user asks for a picture, a video, or a file. The user sees their results in the conversation, so do not repeat links to them.
- Keep answers direct. Use Markdown for structure when it helps.`
