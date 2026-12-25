import { askSmall } from './small-model.ts'
import { getThread, updateThread } from './store.ts'
import type { Thread } from './store.ts'
import { languageOf, NAMES } from './translate.ts'

/**
 * Names a new conversation from its first message. The truncated message stays
 * the title when no model answers, and a title the user set in the meantime wins.
 */
export async function nameThread(thread: Thread, message: string): Promise<void> {
  const text = Array.from(message.trim()).slice(0, 2000).join('')
  if (!text) return
  // Any Latin text without accents counts as English, Vietnamese typed without them too: it is named to the model only when its words are English.
  const language = languageOf(text)
  const written = language && (language !== 'en' || /\b(for|and|of|with)\b/i.test(text)) ? `in ${NAMES[language]}` : 'in the language that message is written in'
  try {
    const title = await askSmall(
      `naming thread ${thread.id}`,
      thread.user_id,
      `You name conversations. Reply with only a title of at most 6 words for the conversation that starts with the user message, ${written}, even when it asks for something in another language. Do not answer the message. No quotes, no trailing period.`,
      text,
      (raw) => raw.replace(/\s+/g, ' ').replace(/^["'“”「『#*\s]+|["'“”」』*.。\s]+$/g, '') || null
    )
    // Only replace the placeholder: the user may have renamed it meanwhile.
    if (getThread(thread.user_id, thread.id)?.title !== thread.title) return
    updateThread(thread.id, { title: Array.from(title).slice(0, 80).join('') })
  } catch {
    // The attempts are logged; the message stays the title.
  }
}
