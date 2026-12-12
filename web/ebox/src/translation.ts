import { useEffect, useSyncExternalStore } from 'react'

import { api, LANGUAGES } from './api'
import type { Language } from './api'
import i18n from './i18n'

/**
 * Others' writing in the reader's language. Texts from the whole page are
 * sent together a moment after they appear; each answer is kept for the
 * session, and the server keeps it for everyone. The original stays what
 * counts: every translated text can be read as written.
 */

type Result = { state: 'pending' } | { state: 'done'; text: string | null } | { state: 'failed' }

// Nothing is translated until the account's language is known, so no text goes to the wrong language first.
let reader: { lang: Language; on: boolean; known: boolean } = { lang: 'en', on: true, known: false }
const results = new Map<string, Result>()
const listeners = new Set<() => void>()
let queue: string[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let version = 0

const keyOf = (text: string) => `${reader.lang}\u0000${text}`
const changed = () => {
  version += 1
  for (const listener of listeners) listener()
}

/** Sets the reader's language and whether to translate; called with the account's preferences. */
export function setReader(lang: Language, on: boolean): void {
  if (reader.known && reader.lang === lang && reader.on === on) return
  reader = { lang, on, known: true }
  changed()
}

export function readerLanguage(): { lang: Language; on: boolean } {
  return reader
}

async function flush(): Promise<void> {
  timer = null
  const lang = reader.lang
  const texts = queue
  queue = []
  // Requests of about 6000 characters, side by side: each comes back as soon as it is done.
  const requests: string[][] = []
  let size = 0
  for (const text of texts) {
    if (requests.length === 0 || size + text.length > 6000 || requests.at(-1)!.length >= 40) {
      requests.push([])
      size = 0
    }
    requests.at(-1)!.push(text)
    size += text.length
  }
  await Promise.all(
    requests.map(async (batch) => {
      try {
        const answer = await api.translate(batch, lang)
        batch.forEach((text, index) =>
          results.set(
            `${lang}\u0000${text}`,
            answer.failed.includes(index) ? { state: 'failed' } : { state: 'done', text: answer.texts[index] ?? null }
          )
        )
      } catch {
        for (const text of batch) results.set(`${lang}\u0000${text}`, { state: 'failed' })
      }
      changed()
    })
  )
}

function request(text: string): void {
  const key = keyOf(text)
  const known = results.get(key)
  if (known && known.state !== 'failed') return
  results.set(key, { state: 'pending' })
  queue.push(text)
  timer ??= setTimeout(() => void flush(), 150)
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
  /** Asked for and not back yet. */
  pending: boolean
  failed: boolean
  retry: () => void
}

/** One text in the reader's language. `skip` leaves the reader's own writing as it is. */
export function useTranslated(text: string, skip = false): Translated {
  const lang = useSyncExternalStore(subscribe, () => `${reader.lang}:${reader.known}`)
  useVersion()
  const active = reader.known && reader.on && !skip && text.trim().length > 0 && text.length <= 6000
  useEffect(() => {
    if (active) request(text)
  }, [active, text, lang])
  const result = active ? results.get(keyOf(text)) : undefined
  return {
    text: result?.state === 'done' && result.text ? result.text : text,
    translated: result?.state === 'done' && Boolean(result.text),
    pending: result?.state === 'pending',
    failed: result?.state === 'failed',
    retry: () => {
      results.delete(keyOf(text))
      request(text)
      changed()
    },
  }
}

/** Many short texts, such as a Box's labels: a lookup that falls back to the original. */
export function useTranslatedMap(texts: string[]): (text: string) => string {
  const key = useSyncExternalStore(subscribe, () => `${reader.lang}:${reader.on}:${reader.known}`)
  useVersion()
  const joined = texts.join('\u0001')
  useEffect(() => {
    if (!reader.on || !reader.known) return
    for (const text of joined.split('\u0001')) if (text.trim() && text.length <= 6000) request(text)
  }, [joined, key])
  return (text: string) => {
    if (!reader.on) return text
    const result = results.get(keyOf(text))
    return result?.state === 'done' && result.text ? result.text : text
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
