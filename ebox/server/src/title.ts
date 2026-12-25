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
  const sure = language !== 'en' || /\b(for|and|of|with)\b/i.test(text)
  const written = language && sure ? `in ${NAMES[language]}` : 'in the language that message is written in'
  // A request for an answer in another language can pull the title into that language.
  const fits = (title: string) => {
    const words = title.match(/\p{L}+/gu) ?? []
    // A short Vietnamese title can have only accents that other languages share, as in "Danh sách bàn giao kho", and reads as English.
    const accented = words.filter((word) => /[à-ỹ]/i.test(word.normalize('NFC'))).length >= words.length * 0.3
    const read = languageOf(title)
    const got = read === 'en' && accented && language !== 'fr' ? 'vi' : read
    if (!got || !language || got === language) return true
    // Short French without accents reads as English, and a Japanese title in kanji only as Chinese.
    if ((language === 'fr' && got === 'en') || (language === 'ja' && got === 'zh')) return true
    return !sure && (got === 'vi' || got === 'fr')
  }
  // Better than the whole message when no model's title fits, such as one that is mostly a product name.
  let spare = ''
  try {
    const title = await askSmall(
      `naming thread ${thread.id}`,
      thread.user_id,
      `You name conversations. Reply with only a title of at most 6 words for the conversation that starts with the user message, ${written}, even when it asks for something in another language. Do not answer the message. No quotes, no trailing period.`,
      text,
      (raw) => {
        const name = raw.replace(/\s+/g, ' ').replace(/^["'“”「『#*\s]+|["'“”」』*.。\s]+$/g, '')
        if (fits(name)) return name || null
        spare ||= name
        return null
      }
    ).catch((error: unknown) => {
      if (spare) return spare
      throw error
    })
    // Only replace the placeholder: the user may have renamed it meanwhile.
    if (getThread(thread.user_id, thread.id)?.title !== thread.title) return
    updateThread(thread.id, { title: Array.from(title).slice(0, 80).join('') })
  } catch {
    // The attempts are logged; the message stays the title.
  }
}
