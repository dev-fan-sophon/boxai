import { PROVIDER_ID, userModels } from './models.ts'
import { getThread, updateThread } from './store.ts'
import type { Thread } from './store.ts'
import { languageOf, NAMES, translateModel } from './translate.ts'

/**
 * Names a new conversation from its first message, billed like any other call.
 * The small model answers in a second or two; the conversation's own model is
 * asked when that fails. The truncated first message stays the title when both
 * do, and a title the user set in the meantime wins.
 */
export async function nameThread(thread: Thread, message: string): Promise<void> {
  const text = Array.from(message.trim()).slice(0, 2000).join('')
  if (!text) return
  // Any Latin text without accents counts as English, Vietnamese typed without them too: it is named to the model only when its words are English.
  const language = languageOf(text)
  const written = language && (language !== 'en' || /\b(for|and|of|with)\b/i.test(text)) ? `in ${NAMES[language]}` : 'in the language that message is written in'
  for (const id of new Set([translateModel(), thread.model])) {
    try {
      const models = userModels(thread.user_id, [id])
      const model = models.getModel(PROVIDER_ID, id)
      if (!model) continue
      const answer = await models.complete(
        model,
        {
          systemPrompt:
            `You name conversations. Reply with only a title of at most 6 words for the conversation that starts with the user message, ${written}, even when it asks for something in another language. Do not answer the message. No quotes, no trailing period.`,
          messages: [{ role: 'user', content: text, timestamp: Date.now() }],
        },
        { maxTokens: 2000, signal: AbortSignal.timeout(id === thread.model ? 120_000 : 20_000) }
      )
      if (answer.stopReason === 'error' || answer.stopReason === 'aborted') throw new Error(answer.errorMessage ?? answer.stopReason)
      const title = answer.content
        .map((part) => (part.type === 'text' ? part.text : ''))
        .join('')
        .replace(/\s+/g, ' ')
        .replace(/^["'“”「『#*\s]+|["'“”」』*.。\s]+$/g, '')
      if (!title) throw new Error('the title was empty')
      // Only replace the placeholder: the user may have renamed it meanwhile.
      if (getThread(thread.user_id, thread.id)?.title !== thread.title) return
      updateThread(thread.id, { title: Array.from(title).slice(0, 80).join('') })
      return
    } catch (error) {
      console.error(`agent could not name thread ${thread.id} with ${id}:`, error instanceof Error ? error.message : error)
    }
  }
}
