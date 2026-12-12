import { createHash } from 'node:crypto'

import { glossaryLines, teamGlossary, termsIn, termsKey } from './glossary.ts'
import type { Term } from './glossary.ts'
import { PROVIDER_ID, userModels } from './models.ts'
import { db } from './store.ts'

/**
 * People in one team read in different languages. What someone wrote is
 * stored once, as written; each reader sees it in their own language,
 * translated by a small model through the gateway and kept, so a text is
 * translated once per language. The original stays what counts.
 */

export const LANGUAGES = ['en', 'vi', 'zh', 'fr', 'ru', 'ja'] as const
export type Language = (typeof LANGUAGES)[number]
const NAMES: Record<Language, string> = {
  en: 'English',
  vi: 'Vietnamese',
  zh: 'Simplified Chinese',
  fr: 'French',
  ru: 'Russian',
  ja: 'Japanese',
}

export const MAX_TEXTS = 60
export const MAX_TEXT_CHARS = 6000
/** Small batches run side by side, so a page of long answers comes back within the proxy's 100 seconds. */
const MAX_BATCH_CHARS = 2500
const DEADLINE_MS = 85_000

export function translateModel(): string {
  return process.env.EBOX_TRANSLATE_MODEL?.trim() || 'claude-haiku-4-5'
}

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS user_prefs (
      user_id INTEGER PRIMARY KEY,
      lang TEXT NOT NULL,
      translate INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS translations (
      key TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  ready = true
  return database
}

export type Prefs = { lang: Language | null; translate: boolean }

export function prefsOf(userId: number): Prefs {
  const row = store().prepare('SELECT lang, translate FROM user_prefs WHERE user_id = ?').get(userId) as { lang: string; translate: number } | undefined
  return { lang: row && isLanguage(row.lang) ? row.lang : null, translate: row ? row.translate === 1 : true }
}

export function setPrefs(userId: number, prefs: { lang: Language; translate: boolean }): void {
  store()
    .prepare('INSERT INTO user_prefs (user_id, lang, translate) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET lang = excluded.lang, translate = excluded.translate')
    .run(userId, prefs.lang, prefs.translate ? 1 : 0)
}

/**
 * The language a text is written in, from its letters; '' when it has none
 * worth translating. Vietnamese is told apart from French by its own
 * letters, Japanese from Chinese by kana; other Latin text counts as English.
 */
export function languageOf(text: string): Language | '' {
  const letters = text.replace(/https?:\/\/\S+|@[\w.-]+|`[^`]*`/g, '')
  // The script most of the text is written in; a Vietnamese term in a Chinese reply keeps it Chinese.
  const han = (letters.match(/[\u4e00-\u9fff]/g) ?? []).length
  const kana = (letters.match(/[\u3040-\u30ff]/g) ?? []).length
  const cyrillic = (letters.match(/[\u0400-\u04ff]/g) ?? []).length
  const words = letters.match(/[a-zà-ỹđ]{2,}/gi) ?? []
  const latin = words.join('').length
  // One Chinese character says about as much as three Latin letters.
  const cjk = (han + kana) * 3
  if (cjk > 0 && cjk >= latin && cjk >= cyrillic) return kana > 0 ? 'ja' : 'zh'
  if (cyrillic > 0 && cyrillic >= latin) return 'ru'
  if (words.length === 0) return ''
  const vietnamese = words.filter((word) => /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹãõĩũ]/i.test(word)).length
  if (vietnamese / words.length >= 0.3) return 'vi'
  if (/[çœèëîïùûàâéêô]/i.test(letters) && /\b(le|la|les|des|est|et|pour|une|vous|nous)\b/i.test(letters)) return 'fr'
  return 'en'
}

/** A translation's cache key: its language, its text, and the glossary terms it used, if any. */
const keyOf = (lang: Language, text: string, terms = '') =>
  createHash('sha256').update(terms ? `${lang}\u0000${text}\u0000${terms}` : `${lang}\u0000${text}`).digest('hex')

const PROMPT = (lang: Language, terms: Term[]) => `You translate workplace messages for a team whose members read different languages.
Translate each string of the JSON array the user sends into ${NAMES[lang]}. Reply with only a JSON array of the translations, the same length and order.
- Keep Markdown, line breaks, and HTML-free structure as they are.
- Keep exactly as written: people's names, @mentions, numbers, amounts and currencies, dates, times, codes, IDs, file names and paths, URLs, and text in backticks.
- Translate meaning plainly and keep the tone. Do not add, explain, or leave anything out.
- A string already in ${NAMES[lang]} comes back unchanged.${
  terms.length > 0
    ? `\n- The team's glossary: when a string uses one of these terms, in any language, write the term's ${NAMES[lang]} form (${lang}) exactly; a term without that form stays as written.\n${glossaryLines(terms)}`
    : ''
}`

/** Translations under way, so two readers asking at once share one call. */
const pending = new Map<string, Promise<string>>()

/** The second model, used when the first is slow or fails: an upstream can stall for a minute. */
export function fallbackModel(): string {
  return process.env.EBOX_TRANSLATE_FALLBACK?.trim() || 'deepseek-v4.1-flash'
}

async function callModel(userId: number, lang: Language, texts: string[], terms: Term[]): Promise<string[]> {
  const deadline = Date.now() + DEADLINE_MS
  const chars = texts.reduce((sum, text) => sum + text.length, 0)
  // The first model gets time for the length it writes; the second gets what is left.
  const first = Math.min(15_000 + chars * 12, DEADLINE_MS - 20_000)
  let last: unknown
  for (const id of [translateModel(), fallbackModel()]) {
    const ms = id === translateModel() ? first : deadline - Date.now()
    try {
      const models = userModels(userId, [id])
      const model = models.getModel(PROVIDER_ID, id)
      if (!model) throw new Error(`translation model ${id} is not available`)
      const answer = await models.complete(
        model,
        { systemPrompt: PROMPT(lang, terms), messages: [{ role: 'user', content: JSON.stringify(texts), timestamp: Date.now() }] },
        { maxTokens: 8000, signal: AbortSignal.timeout(ms) }
      )
      if (answer.stopReason === 'error' || answer.stopReason === 'aborted') throw new Error(answer.errorMessage ?? answer.stopReason)
      const parsed = parseTranslations(answer.content.map((part) => (part.type === 'text' ? part.text : '')).join(''), texts.length)
      if (!parsed) throw new Error('the translation was not a JSON array of the same length')
      return parsed
    } catch (error) {
      console.error(`translation with ${id} failed:`, error instanceof Error ? error.message : error)
      last = error
    }
  }
  throw last
}

/** Whether `output` is a translation of `text`, not the same words back in their own language. */
export function translated(text: string, output: string, source: Language | ''): boolean {
  if (!output.trim()) return false
  if (output.trim() === text.trim()) return false
  return !source || languageOf(output) !== source
}

/** The model's array of strings, from a reply that may wrap it in a code fence; null when it does not fit. */
export function parseTranslations(raw: string, length: number): string[] | null {
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end <= start) return null
  try {
    const value = JSON.parse(raw.slice(start, end + 1)) as unknown
    if (!Array.isArray(value) || value.length !== length || !value.every((item) => typeof item === 'string')) return null
    return value as string[]
  } catch {
    return null
  }
}

/**
 * Each text in `lang`, or null where it is already in `lang` or has nothing
 * to translate. New translations are billed to `userId`, the reader.
 */
export async function translateTexts(
  userId: number,
  texts: string[],
  lang: Language,
  workspaceId: number | null = null
): Promise<{ texts: (string | null)[]; failed: number[] }> {
  const database = store()
  const glossary = teamGlossary(workspaceId)
  const used = texts.map((text) => termsIn(glossary, text))
  const keyFor = (index: number) => keyOf(lang, texts[index]!, termsKey(used[index]!))
  const result: (string | null)[] = texts.map(() => null)
  const todo: { index: number; text: string; key: string; terms: Term[] }[] = []
  const waits: Promise<void>[] = []
  texts.forEach((text, index) => {
    const source = languageOf(text)
    if (!source || source === lang) return
    const key = keyFor(index)
    const cached = database.prepare('SELECT text FROM translations WHERE key = ?').get(key) as { text: string } | undefined
    if (cached && translated(text, cached.text, source)) {
      result[index] = cached.text
      return
    }
    const running = pending.get(key)
    if (running) {
      waits.push(running.then((value) => void (result[index] = value), () => void failedKeys.add(key)))
      return
    }
    if (!todo.some((item) => item.key === key)) todo.push({ index, text, key, terms: used[index]! })
  })

  // Batches small enough for one answer.
  const batches: (typeof todo)[] = []
  let size = 0
  for (const item of todo) {
    const length = Array.from(item.text).length
    if (batches.length === 0 || size + length > MAX_BATCH_CHARS) {
      batches.push([])
      size = 0
    }
    batches.at(-1)!.push(item)
    size += length
  }
  const failedKeys = new Set<string>()
  const insert = database.prepare('INSERT OR REPLACE INTO translations (key, text, created_at) VALUES (?, ?, ?)')
  await Promise.all(
    batches.map(async (batch) => {
      const call = callModel(
        userId,
        lang,
        batch.map((item) => item.text),
        [...new Map(batch.flatMap((item) => item.terms).map((term) => [term.id, term])).values()]
      )
      batch.forEach((item, at) => {
        const one = call.then((values) => values[at]!)
        one.catch(() => undefined)
        pending.set(item.key, one)
      })
      try {
        const values = await call
        batch.forEach((item, at) => {
          // A text the model gave back in its own language is not a translation: report it, so the reader can retry.
          if (!translated(item.text, values[at]!, languageOf(item.text))) {
            failedKeys.add(item.key)
            return
          }
          insert.run(item.key, values[at]!, Date.now())
          result[item.index] = values[at]!
        })
      } catch (error) {
        console.error(`translation of ${batch.length} texts failed:`, error instanceof Error ? error.message : error)
        for (const item of batch) failedKeys.add(item.key)
      } finally {
        for (const item of batch) pending.delete(item.key)
      }
    })
  )
  await Promise.all(waits)
  // Duplicates of a text in this request take the first one's translation.
  texts.forEach((text, index) => {
    if (result[index] !== null) return
    const first = texts.indexOf(text)
    if (first !== index) result[index] = result[first] ?? null
  })
  const failed = texts.flatMap((text, index) => (result[index] === null && failedKeys.has(keyFor(index)) ? [index] : []))
  return { texts: result, failed }
}

/** One text for a reader who wants translations, such as a push; the original when it fails. */
export async function forReader(readerId: number, billTo: number, text: string, workspaceId: number | null): Promise<string> {
  const prefs = prefsOf(readerId)
  if (!prefs.lang || !prefs.translate || !text.trim()) return text
  try {
    return (await translateTexts(billTo, [text], prefs.lang, workspaceId)).texts[0] ?? text
  } catch (error) {
    console.error('could not translate for a reader:', error)
    return text
  }
}
