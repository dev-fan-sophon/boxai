import { useEffect, useMemo, useSyncExternalStore } from 'react'

import { api, LANGUAGES } from './api'
import { reportProblem } from './funding'
import type { Language } from './api'
import i18n from './i18n'

/**
 * Others' writing in the reader's language. Texts from the whole page are
 * sent together a moment after they appear; each answer is kept for the
 * session, and the server keeps it for everyone. The original stays what
 * counts: every translated text can be read as written.
 */

type Result = { state: 'pending' } | { state: 'done'; text: string | null; check: boolean } | { state: 'failed' }

// Nothing is translated until the account's language is known, so no text goes to the wrong language first.
let reader: { lang: Language; on: boolean; known: boolean } = { lang: 'en', on: true, known: false }
const results = new Map<string, Result>()
const listeners = new Set<() => void>()
let queue: string[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let version = 0
let generation = 0
const limit = 6000

const keyOf = (text: string) => `${reader.lang}\u0000${text}`
const changed = () => {
  version += 1
  for (const listener of listeners) listener()
}

/** Discard obsolete responses as well as session hits after a glossary edit. */
export function refreshTranslations(): void {
  generation++
  results.clear()
  queue = []
  changed()
}

/** Sets the reader's language and whether to translate; called with the account's preferences. */
export function setReader(lang: Language, on: boolean): void {
  if (reader.known && reader.lang === lang && reader.on === on) return
  // A queued request belongs to the old reader language, not the next flush.
  for (const text of queue) results.delete(keyOf(text))
  queue = []
  reader = { lang, on, known: true }
  changed()
}

export function readerLanguage(): { lang: Language; on: boolean } {
  return reader
}

async function flush(): Promise<void> {
  timer = null
  const started = generation
  const lang = reader.lang
  const texts = queue
  queue = []
  /** Shows what a request answered; returns the texts that still need a model. */
  const ask = async (batch: string[], known: boolean): Promise<string[]> => {
    let later: number[] = []
    try {
      const answer = await api.translate(batch, lang, known)
      if (!known) reportProblem(answer.problem)
      if (started !== generation) return []
      later = answer.later ?? []
      batch.forEach((text, index) => {
        if (later.includes(index)) return
        results.set(
          `${lang}\u0000${text}`,
          answer.failed.includes(index) ? { state: 'failed' } : { state: 'done', text: answer.texts[index] ?? null, check: answer.check.includes(index) }
        )
      })
    } catch {
      if (started !== generation) return []
      for (const text of batch) results.set(`${lang}\u0000${text}`, { state: 'failed' })
    }
    changed()
    return later.map((index) => batch[index]!)
  }
  // What the server already has shows at once; new text follows, labels apart from longer text, so neither holds up the sidebar.
  const rest = (await Promise.all(batches(texts, 40).map((batch) => ask(batch, true)))).flat()
  const isLabel = (text: string) => text.length <= 60
  await Promise.all([...batches(rest.filter(isLabel), 12), ...batches(rest.filter((text) => !isLabel(text)), 40)].map((batch) => ask(batch, false)))
}

/** Requests of about 6000 characters and at most `most` texts, to send side by side: each comes back as soon as it is done. */
function batches(texts: string[], most: number): string[][] {
  const result: string[][] = []
  let size = 0
  for (const text of texts) {
    if (result.length === 0 || size + text.length > limit || result.at(-1)!.length >= most) {
      result.push([])
      size = 0
    }
    result.at(-1)!.push(text)
    size += text.length
  }
  return result
}

type Piece = { text: string; literal?: boolean }

/** Keep Markdown code, link targets and boundary whitespace out of long-message requests. */
export function translationPieces(text: string): Piece[] {
  if (!text.trim()) return [{ text, literal: true }]
  if (text.length <= limit) return [{ text }]
  const pieces: Piece[] = []
  const blocks = text.split(/(^ {0,3}```[^\n]*\n[\s\S]*?(?:^ {0,3}```+[ \t]*(?=\r?$)|(?![\s\S]))|^ {0,3}~~~[^\n]*\n[\s\S]*?(?:^ {0,3}~~~+[ \t]*(?=\r?$)|(?![\s\S]))|`[^`\n]+`|!?\[(?=[^\]\n]*\]\()|\]\([^\n)]*\)|https?:\/\/\S+)/gm)
  for (const [index, block] of blocks.entries()) {
    if (index % 2) {
      pieces.push({ text: block, literal: true })
      continue
    }
    for (let start = 0; start < block.length;) {
      let end = Math.min(start + limit, block.length)
      if (end < block.length) {
        const window = block.slice(start, end)
        const newline = window.lastIndexOf('\n')
        const boundary = newline >= 0 ? newline : window.lastIndexOf(' ')
        if (boundary >= 0) end = start + boundary + 1
        else if (/[\uD800-\uDBFF]/.test(window.at(-1)!)) end--
      }
      const part = block.slice(start, end)
      const body = part.trim()
      const prefix = part.length - part.trimStart().length
      if (prefix) pieces.push({ text: part.slice(0, prefix), literal: true })
      if (body) pieces.push({ text: body })
      if (prefix + body.length < part.length) pieces.push({ text: part.slice(prefix + body.length), literal: true })
      start = end
    }
  }
  return pieces
}

function request({ text, literal }: Piece): void {
  if (literal) return
  const key = keyOf(text)
  const known = results.get(key)
  if (known && known.state !== 'failed') return
  results.set(key, { state: 'pending' })
  queue.push(text)
  timer ??= setTimeout(() => void flush(), 150)
}

function readPieces(pieces: Piece[]) {
  let pending = false
  let failed = false
  let translated = false
  let check = false
  const text = pieces.map((piece) => {
    if (piece.literal) return piece.text
    const result = results.get(keyOf(piece.text))
    pending ||= !result || result.state === 'pending'
    failed ||= result?.state === 'failed'
    if (result?.state !== 'done' || !result.text) return piece.text
    translated = true
    check ||= result.check
    return result.text
  }).join('')
  return { text, pending, failed, translated, check }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller whenever a translation arrives or the reader changes. */
function useVersion(): number {
  return useSyncExternalStore(subscribe, () => version)
}

export type Translated = {
  /** What to show: the translation, or the original while it loads, fails, or is not needed. */
  text: string
  translated: boolean
  /** An amount or reference number in the translation differs from the original. */
  check: boolean
  /** Asked for and not back yet. */
  pending: boolean
  failed: boolean
  retry: () => void
}

/** One text in the reader's language. `skip` leaves the reader's own writing as it is. */
export function useTranslated(text: string, skip = false): Translated {
  useVersion()
  const lang = reader.lang
  const revision = generation
  const active = reader.known && reader.on && !skip
  const pieces = useMemo(() => active ? translationPieces(text) : [{ text, literal: true }], [active, text])
  useEffect(() => {
    pieces.forEach(request)
  }, [pieces, lang, revision])
  return {
    ...readPieces(pieces),
    retry: () => {
      pieces.forEach(request)
      changed()
    },
  }
}

/** Many short texts, such as a Box's labels: a lookup that falls back to the original. */
export function useTranslatedMap(texts: string[]): (text: string) => string {
  useVersion()
  const key = `${reader.lang}:${reader.on}:${reader.known}:${generation}`
  const joined = JSON.stringify(texts)
  const map = useMemo(() => new Map((JSON.parse(joined) as string[]).map((text) => [text, translationPieces(text)])), [joined])
  useEffect(() => {
    if (!reader.on || !reader.known) return
    for (const pieces of map.values()) pieces.forEach(request)
  }, [map, key])
  return (text: string) => {
    const pieces = map.get(text)
    return reader.on && pieces ? readPieces(pieces).text : text
  }
}

/** The interface's language as one the reader can choose. */
export function interfaceLanguage(): Language {
  const current = (i18n.resolvedLanguage ?? i18n.language ?? 'en').slice(0, 2) as Language
  return LANGUAGES.includes(current) ? current : 'en'
}

/**
 * Makes `lang` the reader's language everywhere: this interface, the main
 * site (they share the key), and the account, so pushes and other devices
 * follow it.
 */
export async function chooseLanguage(lang: Language, on: boolean): Promise<void> {
  localStorage.setItem('i18nextLng', lang)
  await i18n.changeLanguage(lang)
  setReader(lang, on)
  await api.setPrefs({ lang, translate: on })
}
