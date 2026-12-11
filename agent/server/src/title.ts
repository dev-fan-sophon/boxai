import { PROVIDER_ID, userModels } from './models.ts'
import { getThread, updateThread } from './store.ts'
import type { Thread } from './store.ts'

/**
 * Names a new conversation from its first message with the model the user
 * chose, billed like any other call. The truncated first message stays the
 * title when this fails, and a title the user set in the meantime wins.
 */
export async function nameThread(thread: Thread, message: string): Promise<void> {
  const text = Array.from(message.trim()).slice(0, 2000).join('')
  if (!text) return
  try {
    const models = userModels(thread.user_id, [thread.model])
    const model = models.getModel(PROVIDER_ID, thread.model)
    if (!model) return
    const answer = await models.complete(
      model,
      {
        systemPrompt:
          'You name conversations. Reply with only a title of at most 6 words for the conversation that starts with the user message, in the language of that message. No quotes, no trailing period.',
        messages: [{ role: 'user', content: text, timestamp: Date.now() }],
      },
      { maxTokens: 400, signal: AbortSignal.timeout(120_000) }
    )
    const title = answer.content
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('')
      .replace(/\s+/g, ' ')
      .replace(/^["'“”「『#*\s]+|["'“”」』*.。\s]+$/g, '')
    if (answer.stopReason === 'error' || answer.stopReason === 'aborted') {
      console.error(`agent could not name thread ${thread.id}: ${answer.errorMessage ?? answer.stopReason}`)
      return
    }
    if (!title) return
    // Only replace the placeholder: the user may have renamed it meanwhile.
    if (getThread(thread.user_id, thread.id)?.title !== thread.title) return
    updateThread(thread.id, { title: Array.from(title).slice(0, 80).join('') })
  } catch (error) {
    console.error(`agent could not name thread ${thread.id}:`, error)
  }
}
