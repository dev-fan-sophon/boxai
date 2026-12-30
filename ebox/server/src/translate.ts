import { createHash } from 'node:crypto'

import { glossaryLines, teamGlossary, termsIn, termsKey } from './glossary.ts'
import type { Term } from './glossary.ts'
import { prefsOf } from './prefs.ts'
import type { Language } from './prefs.ts'
import { PRESET_ROLES } from './roles.ts'
import { backupModel, complete, smallModel } from './small-model.ts'
import { db } from './store.ts'
import { SPACE_TEMPLATES } from './templates.ts'
import { isFunding, problemOf } from './problems.ts'
import type { Problem } from './problems.ts'

/**
 * People in one team read in different languages. What someone wrote is
 * stored once, as written; each reader sees it in their own language,
 * translated by a small model through the gateway and kept, so a text is
 * translated once per language. The original stays what counts.
 */

export const NAMES: Record<Language, string> = {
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
/** The longest text taken for a name when both models give it back unchanged; a sentence left as it was is a failure. */
const NAME_CHARS = 40

/** Names, summaries, goals and examples of the built-in desks, and the common roles, by any of their wordings: these need no model. */
const builtIn = new Map<string, Partial<Record<Language, string>>>(
  [...SPACE_TEMPLATES.flatMap((template) => [template.name, template.summary, template.goal, template.spec.dashboard.example]), ...PRESET_ROLES.map((role) => role.label)].flatMap((words) =>
    [words.vi, words.en, words.zh].map((text) => [text, words] as const)
  )
)

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS translations (
      key TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  ready = true
  return database
}

/** How much a text says in each script: one Chinese character says about as much as three Latin letters. */
function scripts(text: string) {
  const letters = text.normalize('NFC').replace(literals, ' ')
  const han = (letters.match(/[\u4e00-\u9fff]/g) ?? []).length
  const kana = (letters.match(/[\u3040-\u30ff]/g) ?? []).length
  const cyrillic = (letters.match(/[\u0400-\u04ff]/g) ?? []).length
  const words = letters.match(/\p{Script=Latin}{2,}/gu) ?? []
  return { letters, kana, cjk: (han + kana) * 3, cyrillic, words, latin: words.join('').length }
}

/**
 * The language a text is written in, from its letters; '' when it has none
 * worth translating. Vietnamese is told apart from French by its own
 * letters, Japanese from Chinese by kana; other Latin text counts as English.
 */
export function languageOf(text: string): Language | '' {
  // The script most of the text is written in; a Vietnamese term in a Chinese reply keeps it Chinese.
  const { letters, kana, cjk, cyrillic, words, latin } = scripts(text)
  if (cjk > 0 && cjk >= latin && cjk >= cyrillic) return kana > 0 ? 'ja' : 'zh'
  if (cyrillic > 0 && cyrillic >= latin) return 'ru'
  if (words.length === 0) return ''
  const vietnamese = words.filter((word) => /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹãõĩũ]/i.test(word)).length
  if (vietnamese / words.length >= 0.3) return 'vi'
  if (/[çœèëîïùûàâéêô]/i.test(letters) && /\b(le|la|les|des|est|et|pour|une|vous|nous)\b/i.test(letters)) return 'fr'
  // Short greetings and business labels can contain only shared Latin accents.
  const accented = words.filter((word) => /[àáèéìíòóùúý]/i.test(word))
  if (accented.length / words.length >= 0.25 && accented.some((word) =>
    /^(chào|báo|giá|cám|có|là|và|lòng|ngày|gì|tài|chính|hàng|hóa|tháng|toán)$/i.test(word)
  )) return 'vi'
  return 'en'
}

/** A line says a sentence from about eight Chinese characters or five English words; shorter ones are names and labels. */
const LINE_WEIGHT = 24
/** Lines in another language make a text mixed from about two sentences' worth. */
const ASIDE_WEIGHT = 45

/**
 * The language a reader of `lang` needs a text translated from, or '' when nothing does: the
 * language most of it is written in, or, when that is the reader's, the language of whole lines
 * of prose written in another, as when Ebox answers one person in Chinese and asks the next in
 * English. Table rows are left out: their cells are names and values.
 */
export function sourceFor(text: string, lang: Language): Language | '' {
  const main = languageOf(text)
  if (main !== lang) return main
  const asides = new Map<Language, number>()
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('|')) continue
    const language = languageOf(line)
    if (!language || language === lang) continue
    const { cjk, cyrillic, latin } = scripts(line)
    const weight = Math.max(cjk, cyrillic, latin)
    if (weight >= LINE_WEIGHT) asides.set(language, (asides.get(language) ?? 0) + weight)
  }
  const [aside, weight] = [...asides].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return weight >= ASIDE_WEIGHT ? aside : ''
}

/** A translation's cache key: its language, its text, and the glossary terms it used, if any. */
const keyOf = (lang: Language, text: string, terms = '') =>
  createHash('sha256').update(terms ? `${lang}\u0000${text}\u0000${terms}` : `${lang}\u0000${text}`).digest('hex')

/** How the model uses the glossary. It is part of the cache key, so a changed rule makes those translations again. */
const glossaryRule = (lang: Language, terms: Term[]) =>
  `- The team's glossary: when a string uses one of these terms, in any language, write the term's ${NAMES[lang]} form (${lang}) exactly; a term without that form stays as written.\n${glossaryLines(terms)}`

const PROMPT = (lang: Language, terms: Term[]) => `You translate workplace messages for a team whose members read different languages.
Translate each string of the JSON array the user sends into ${NAMES[lang]}. Reply with only a JSON array of the translations, the same length and order.
- Keep Markdown, line breaks, and HTML-free structure as they are.
- Keep exactly as written: people's names, @mentions, numbers and amounts, currency codes and signs, times, codes, IDs, file names and paths, URLs, and text in backticks.
- A person's name keeps its own letters, also beside a title: 林岚总监 is "Giám đốc 林岚" in Vietnamese and "Director 林岚" in English, never Lâm Lam or Lin Lan; Nguyễn Văn An stays Nguyễn Văn An in Chinese.
- Translate a currency's name: 越南盾 or 盾 is đồng in Vietnamese and Vietnamese dong in English.
- Write a date the way ${NAMES[lang]} does, with only the parts it was given: a day given without its month stays without one. Never work out a month or a year.
- Translate meaning plainly and keep the tone. Do not add, explain, or leave anything out.
- A string already in ${NAMES[lang]} comes back unchanged. In a string that mixes languages, translate every part that is not in ${NAMES[lang]}.${terms.length > 0 ? `\n${glossaryRule(lang, terms)}` : ''}`

/** Translations under way, so two readers asking at once share one call. */
const pending = new Map<string, Promise<string | null>>()

/**
 * Each text's translation, or null where no model translated it. The fallback model retries
 * the texts the first one failed, left untranslated, gave a month they lack, or gave other figures. A translation
 * whose figures no model kept still comes back; `translateTexts` marks it for the reader.
 * A text both models give back unchanged comes back as itself when it is short, such as a
 * company name, or mostly in the reader's language already: it needs no translation.
 */
async function callModel(userId: number, lang: Language, texts: string[], terms: Term[]): Promise<{ values: (string | null)[]; problem?: Problem }> {
  const deadline = Date.now() + DEADLINE_MS
  const chars = texts.reduce((sum, text) => sum + text.length, 0)
  // The first model gets time for the length it writes; the second gets what is left.
  const first = Math.min(15_000 + chars * 12, DEADLINE_MS - 20_000)
  const result: (string | null)[] = texts.map(() => null)
  let rest = texts.map((_, index) => index)
  const unchanged = texts.map(() => 0)
  let problem: Problem | undefined
  for (const id of [smallModel(), backupModel()]) {
    const ms = id === smallModel() ? first : Math.max(1000, deadline - Date.now())
    try {
      const parsed = parseTranslations(await complete(userId, id, PROMPT(lang, terms), JSON.stringify(rest.map((index) => texts[index])), 8000, ms), rest.length)
      if (!parsed) throw new Error('the translation was not a JSON array of the same length')
      const sent = rest.length
      rest = rest.filter((index, at) => {
        const value = parsed[at]!
        if (value.trim() === texts[index]!.trim()) unchanged[index]! += 1
        if (!translated(texts[index]!, value, lang)) return true
        if (!sameFigures(texts[index]!, value)) {
          result[index] ??= value
          return true
        }
        result[index] = value
        return false
      })
      if (rest.length === 0) break
      // Counts only: message text stays out of the log.
      console.error(`translation with ${id}: ${rest.length} of ${sent} texts stayed untranslated, changed a figure or added a month`)
    } catch (error) {
      console.error(`translation with ${id} failed:`, error instanceof Error ? error.message : error)
      // Without balance the second model is refused as well.
      if (isFunding(problemOf(error))) {
        problem = problemOf(error)
        break
      }
    }
  }
  const values = result.map((value, index) => {
    const text = texts[index]!
    const asIs = unchanged[index] === 2 && (Array.from(text.trim()).length <= NAME_CHARS || languageOf(text) === lang)
    return value === null && asIs ? text : value
  })
  return problem ? { values, problem } : { values }
}

// Codes, numbers, links and Markdown marks belong to no language; `languageOf` leaves them out.
const literals = new RegExp([
  /`+[^`]*`+|https?:\/\/[^\s)]+|@[\w.-]+/,
  /[#№]?\b[a-z_]+(?:[-./][a-z_]+)*[-./]?\d\w*(?:[.,:/-]\w+)*/,
  /[#№+−-]?\d+(?:[.,:/-]\d+)*(?:[-_/]?[a-z]+[\w-]*)?[%‰]?/,
  /[+−-]?\p{Sc}|(?<!\p{Script=Latin})(?:VND|VNĐ|USD|EUR|GBP|JPY|CNY|RMB|RUB|AUD|CAD|SGD|đ)(?!\p{Script=Latin})/u,
  /\r?\n|^ {0,3}(?:#{1,6}|[-+*>])(?=\s)|\*+|_+|~~|\]\([^)]*\)|[\[\]|]/,
].map((pattern) => pattern.source).join('|'), 'gimu')

/** Words that multiply the number before them, and the sign that language writes decimals with. */
const MAGNITUDES = [
  { words: 'nghìn|ngàn|k|тыс(?:\\.|\\p{L}*)', by: 1e3, decimal: ',' },
  { words: 'triệu|tr|млн|миллион\\p{L}*', by: 1e6, decimal: ',' },
  { words: 'tỷ|tỉ|milliards?|млрд|миллиард\\p{L}*', by: 1e9, decimal: ',' },
  { words: 'thousand', by: 1e3, decimal: '.' },
  // English and French share the word.
  { words: 'millions?', by: 1e6, decimal: '' },
  { words: 'billion', by: 1e9, decimal: '.' },
].map(({ words, ...rest }) => ({
  ...rest,
  pattern: new RegExp(`(?<![\\p{L}\\d.,])(\\d[\\d.,]*)(?:\\s*[-–~]\\s*(\\d[\\d.,]*))?\\s?(?:${words})(?!\\p{L})`, 'giu'),
}))

/** Amounts in words as digits, so "40 triệu", "4000万" and "40 million" are one amount. */
function inDigits(text: string): string {
  let result = writtenOut(text.normalize('NFC'), 'en')
  for (const { by, decimal, pattern } of MAGNITUDES) {
    result = result.replace(pattern, (_, from: string, to: string | undefined) =>
      [from, to].flatMap((digits) => {
        if (digits === undefined) return []
        // A sign before three digits separates thousands, unless the language's own decimal sign is known.
        const point = decimal || (/[.,]\d{3}$/.test(digits) ? '' : (/[.,]/.exec(digits)?.[0] ?? ''))
        const plain = Array.from(digits, (sign) => (/\d/.test(sign) ? sign : sign === point ? '.' : '')).join('')
        return [Math.round(Number(plain) * by)]
      }).join(' ')
    )
  }
  return result
}

/**
 * The amounts and reference numbers in a text: each run of three or more digits without its
 * separators, so 22.680.000 and 22,680,000 are one amount. Days, hours and other short numbers
 * are left out, because languages write them differently ("12月21日", "December 21").
 */
function figures(text: string): string {
  // French and Russian separate thousands with a space.
  const joined = inDigits(text).replace(/(?<!\d)\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)/g, (amount) => amount.replace(/\D/g, ''))
  return (joined.match(/\d[\d.,]*\d/g) ?? []).map((run) => run.replace(/[.,]/g, '')).filter((digits) => digits.length >= 3).sort().join(' ')
}

const HAN_UNITS: Record<string, number> = { 万: 1e4, 十万: 1e5, 百万: 1e6, 千万: 1e7, 亿: 1e8, 億: 1e8 }
const HAN_AMOUNT = /(?<![\p{Script=Latin}\d.,])(\d[\d,]*(?:\.\d+)?)(?:(\s*[-–~～至到]\s*)(\d[\d,]*(?:\.\d+)?))?\s*(十万|百万|千万|万|亿|億)(?![\d一二三四五六七八九十百千万亿])/gu

/**
 * Chinese counts in ten thousands, which other languages have no word for: a model left "4,000万" as
 * it was, or wrote "2000 vạn". The amount is written out in the reader's way before a model sees it.
 */
export function writtenOut(text: string, lang: Language): string {
  if (lang === 'zh' || lang === 'ja') return text
  const format = new Intl.NumberFormat(lang)
  return text.replace(HAN_AMOUNT, (whole, from: string, dash: string | undefined, to: string | undefined, unit: string, at: number) => {
    const amounts = [from, to].flatMap((digits) => (digits === undefined ? [] : [Math.round(Number(digits.replaceAll(',', '')) * HAN_UNITS[unit]!)]))
    // "1.500万" is fifteen million to a reader of Vietnamese numbers, and fifteen thousand to others.
    if (!amounts.every(Number.isSafeInteger) || (!unit.match(/[亿億]/) && /\.\d{3}$/.test(to ?? from))) return whole
    // Its currency or noun follows without a space in Chinese.
    const next = /^\p{L}/u.test(text.slice(at + whole.length)) ? ' ' : ''
    return amounts.map((amount) => format.format(amount)).join(dash) + next
  })
}

/** Whether a translation kept the original's amounts and reference numbers. */
export function sameFigures(text: string, output: string): boolean {
  return figures(text) === figures(output)
}

const HAN_MONTHS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const VI_MONTHS = ['một', 'hai', 'ba', 'tư', 'năm', 'sáu', 'bảy', 'tám', 'chín', 'mười', 'mười một', 'mười hai']
/** The names of each month, January first, in English, French and Russian; "May", "March" and "mars" are also words, so they count only in a date. */
const NAMED_MONTHS = [
  /(?<!\p{L})(?:january|jan|janvier|январ[ьяюе]|январем|янв)(?!\p{L})/iu,
  /(?<!\p{L})(?:february|feb|février|феврал[ьяюе]|февралём|фев)(?!\p{L})/iu,
  /(?<!\p{L})(?:(?:\d(?:st|nd|rd|th)?|in|of|by|since|until|from|to|before|after|en|de|le|du|fin|début) (?:March|mars)|(?:March|mars) \d|март[ауе]?|мартом)(?!\p{L})/u,
  /(?<!\p{L})(?:april|apr|avril|апрел[ьяюе]|апрелем)(?!\p{L})/iu,
  /(?<!\p{L})(?:(?:\d(?:st|nd|rd|th)?|in|of|by|since|until|from|to|before|after|en|de|le|du|fin|début) (?:May|mai)|(?:May|mai) \d|ма[йяюе]|маем)(?!\p{L})/u,
  /(?<!\p{L})(?:june|jun|juin|июн[ьяюе]|июнем)(?!\p{L})/iu,
  /(?<!\p{L})(?:july|jul|juillet|июл[ьяюе]|июлем)(?!\p{L})/iu,
  /(?<!\p{L})(?:august|aug|août|август[ауе]?|августом)(?!\p{L})/iu,
  /(?<!\p{L})(?:september|sept?|septembre|сентябр[ьяюе]|сентябрём)(?!\p{L})/iu,
  /(?<!\p{L})(?:october|oct|octobre|октябр[ьяюе]|октябрём)(?!\p{L})/iu,
  /(?<!\p{L})(?:november|nov|novembre|ноябр[ьяюе]|ноябрём)(?!\p{L})/iu,
  /(?<!\p{L})(?:december|dec|décembre|декабр[ьяюе]|декабрём)(?!\p{L})/iu,
]

/** The calendar months a text names, 1 to 12: "12月", "十二月", "tháng 12", "ngày 28/12", "December", "декабря". */
function monthsIn(text: string): Set<number> {
  const plain = text.normalize('NFC')
  const found = new Set<number>()
  for (const [, digits] of plain.matchAll(/(?<!\d)(\d{1,2}) ?月/g)) found.add(Number(digits))
  // Both ends of a span: "十到十二月".
  for (const [, from, month] of plain.matchAll(/(?:(十[一二]?|[一二三四五六七八九])[到至、和])?(?<![二三四五六七八九十])(十[一二]?|[一二三四五六七八九])月/g)) {
    for (const name of [from, month]) if (name) found.add(HAN_MONTHS.indexOf(name) + 1)
  }
  if (plain.includes('正月')) found.add(1)
  if (plain.includes('腊月')) found.add(12)
  // "Mỗi tháng 2 lần" counts times, not February.
  for (const [, month] of plain.matchAll(/(?<!(?:mỗi|hàng|hằng|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|vài|mấy|nhiều) )(?<!\p{L})tháng (\d{1,2}|mười (?:một|hai)|\p{L}+)(?![\d\p{L}])(?! (?:lần|ngày|buổi|giờ|triệu|người))/giu)) {
    const word = month!.toLowerCase()
    found.add(/^\d/.test(word) ? Number(word) : word === 'giêng' ? 1 : word === 'chạp' ? 12 : VI_MONTHS.indexOf(word) + 1)
  }
  for (const [, month] of plain.matchAll(/(?<!\p{L})ngày \d{1,2}[/-](\d{1,2})(?!\d)/giu)) found.add(Number(month))
  NAMED_MONTHS.forEach((name, index) => name.test(plain) && found.add(index + 1))
  return new Set([...found].filter((month) => month >= 1 && month <= 12))
}

/**
 * Whether a translation names a month its original does not: a model turned "ngày 28" into
 * "1月28日", and a wrong month reads as a fact. Any number from 1 to 12 in the original counts as
 * its month, since a date can be written "28/12", "T12" or "10-12月".
 */
export function addsMonth(text: string, output: string): boolean {
  const given = monthsIn(text)
  for (const digits of text.match(/\d+/g) ?? []) given.add(Number(digits))
  return [...monthsIn(output)].some((month) => !given.has(month))
}

/** A Chinese character directly against a Latin or Cyrillic letter. */
const GLUED = /[\p{Script=Latin}\p{Script=Cyrillic}]\p{Script=Han}|\p{Script=Han}[\p{Script=Latin}\p{Script=Cyrillic}]/u

/** Whether `output` is `text` in `lang`, with no month of its own, and not the same words back in the language a reader of `lang` needed them translated from. */
export function translated(text: string, output: string, lang: Language): boolean {
  if (!output.trim() || output.trim() === text.trim() || addsMonth(text, output)) return false
  const source = sourceFor(text, lang)
  if (!source) return true
  if (lang !== 'zh' && lang !== 'ja' && /\d\s*(?:[万亿億盾元]|越南盾|人民币|vạn(?!\p{L}))/u.test(output)) return false
  // A word left in Chinese characters inside a sentence in letters, as in "nhân viên销售 địa phương". A name kept as written stands apart from the words around it.
  if (lang !== 'zh' && lang !== 'ja' && GLUED.test(output) && !GLUED.test(text)) return false
  // A Japanese label is often kanji only, such as 採用 for 招聘; by its letters alone it reads as Chinese.
  if (lang === 'ja' && source === 'zh' && /^\p{Script=Han}{1,8}$/u.test(output.trim())) return true
  // Short French, such as "Services administratifs", has no letters to tell it from English: it counts when at least half of its words are new.
  if (lang === 'fr' && source === 'en' && languageOf(output) === 'en') {
    const before = new Set(scripts(text.toLowerCase()).words)
    const words = scripts(output.toLowerCase()).words
    return words.filter((word) => before.has(word)).length * 2 <= words.length
  }
  // Most of the text was in the source language: the translation's main language is another.
  if (languageOf(text) === source) return languageOf(output) !== source
  // Only some lines were: none of them is left.
  return sourceFor(output, lang) !== source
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
 * to translate. New translations are billed to `userId`, the reader. `check`
 * lists the translations whose amounts or reference numbers differ from the
 * original, for the reader to compare. With `knownOnly` no model is called:
 * the texts that need one come back in `later`, for the reader to ask again.
 */
export async function translateTexts(
  userId: number,
  originals: string[],
  lang: Language,
  workspaceId: number | null = null,
  knownOnly = false
): Promise<{ texts: (string | null)[]; failed: number[]; check: number[]; later?: number[]; problem?: Problem }> {
  const database = store()
  const texts = originals.map((text) => writtenOut(text, lang))
  const glossary = teamGlossary(workspaceId)
  // A term with forms in other languages but none in this one is left out, so the model translates it by its meaning
  // instead of copying the English form. A term with a single form, such as a product name, stays as written.
  const usable = glossary.filter((term) => term.forms[lang] || Object.values(term.forms).filter(Boolean).length === 1)
  const used = originals.map((text) => termsIn(usable, text))
  const keys = texts.map((text, index) => {
    const terms = used[index]!
    return keyOf(lang, text, terms.length ? termsKey(terms) + glossaryRule(lang, terms) : '')
  })
  const result: (string | null)[] = texts.map(() => null)
  const todo: { index: number; text: string; key: string; terms: Term[] }[] = []
  const waits: Promise<void>[] = []
  const later: number[] = []
  texts.forEach((text, index) => {
    if (!sourceFor(text, lang)) return
    // The team's glossary goes before Ebox's own wording.
    const own = used[index]!.length === 0 && builtIn.get(originals[index]!)?.[lang]
    if (own) {
      result[index] = own
      return
    }
    const key = keys[index]!
    const cached = database.prepare('SELECT text FROM translations WHERE key = ?').get(key) as { text: string } | undefined
    if (cached && (cached.text === text || translated(text, cached.text, lang))) {
      // A name cached as itself stays as written.
      if (cached.text !== text) result[index] = cached.text
      return
    }
    if (knownOnly) {
      later.push(index)
      return
    }
    const running = pending.get(key)
    if (running) {
      waits.push(running.then((value) => {
        if (value === null) failedKeys.add(key)
        else if (value !== text) result[index] = value
      }))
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
  let problem: Problem | undefined
  const insert = database.prepare('INSERT OR REPLACE INTO translations (key, text, created_at) VALUES (?, ?, ?)')
  await Promise.all(
    batches.map(async (batch) => {
      const call = callModel(
        userId,
        lang,
        batch.map((item) => item.text),
        [...new Map(batch.flatMap((item) => item.terms).map((term) => [term.id, term])).values()]
      )
      await Promise.all(batch.map(async (item, at) => {
        // Readers asking at once share one answer.
        const checked = call.then((answer) => {
          problem ??= answer.problem
          return answer.values[at] ?? null
        })
        pending.set(item.key, checked)
        const value = await checked
        pending.delete(item.key)
        if (value === null) failedKeys.add(item.key)
        else {
          insert.run(item.key, value, Date.now())
          if (value !== item.text) result[item.index] = value
        }
      }))
    })
  )
  await Promise.all(waits)
  // Duplicates of a text in this request take the first one's translation.
  texts.forEach((text, index) => {
    if (result[index] !== null) return
    const first = texts.indexOf(text)
    if (first !== index) result[index] = result[first] ?? null
  })
  const failed = keys.flatMap((key, index) => (result[index] === null && failedKeys.has(key) ? [index] : []))
  const check = texts.flatMap((text, index) => (result[index] !== null && !sameFigures(text, result[index]!) ? [index] : []))
  if (knownOnly) return { texts: result, failed, check, later }
  // Texts refused for lack of balance are in `failed`; `problem` says why, so the interface explains it once.
  return problem ? { texts: result, failed, check, problem } : { texts: result, failed, check }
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
