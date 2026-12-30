import { createHash, randomUUID } from 'node:crypto'

import { companyTerms } from './company.ts'
import { db } from './store.ts'

/**
 * A team's glossary: its own words for roles, documents, products, and
 * places, each with the form the team uses in every language. Everything
 * that turns the team's words into other words reads it: translation, the
 * agent, file summaries, and later speech recognition (as hotwords). One
 * list per team, edited by its admins, so "Giám đốc" is always "总监".
 */

const LANGS = ['en', 'vi', 'zh', 'fr', 'ru', 'ja'] as const
type Lang = (typeof LANGS)[number]

/** `from` marks a term Ebox worked out of the team's memory; saving the memory again replaces those. */
export type Term = { id: string; forms: Partial<Record<Lang, string>>; note: string; from?: 'memory' }

export const MAX_TERMS = 300
const MAX_FORM = 80
const MAX_NOTE = 200

export class GlossaryProblem extends Error {
  readonly status = 400 as const
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS glossaries (
      workspace_id INTEGER PRIMARY KEY,
      terms TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
  ready = true
  return database
}

/** The words in force: the team's own, and the names on its company profile that they do not already cover. */
export function teamGlossary(workspaceId: number | null | undefined): Term[] {
  if (!workspaceId) return []
  const own = ownGlossary(workspaceId)
  const known = new Set(own.flatMap((term) => Object.values(term.forms)).map((form) => normal(form)))
  return [...own, ...companyTerms(workspaceId).filter((term) => !Object.values(term.forms).some((form) => known.has(normal(form))))]
}

/** The list the team's admins edit. */
export function ownGlossary(workspaceId: number): Term[] {
  const row = store().prepare('SELECT terms FROM glossaries WHERE workspace_id = ?').get(workspaceId) as { terms: string } | undefined
  return row ? (JSON.parse(row.terms) as Term[]) : []
}

/** Replaces the team's glossary. A term needs at least one form; the same form may not name two terms. */
export function setGlossary(workspaceId: number, input: unknown): Term[] {
  if (!Array.isArray(input) || input.length > MAX_TERMS) throw new GlossaryProblem(`the glossary is a list of at most ${MAX_TERMS} terms`)
  const terms: Term[] = []
  const seen = new Map<string, string>()
  for (const item of input as Record<string, unknown>[]) {
    const raw = (item?.forms ?? {}) as Record<string, unknown>
    const forms: Term['forms'] = {}
    for (const lang of LANGS) {
      const form = typeof raw[lang] === 'string' ? (raw[lang] as string).trim() : ''
      if (!form) continue
      if (Array.from(form).length > MAX_FORM) throw new GlossaryProblem(`a term must be at most ${MAX_FORM} characters`)
      forms[lang] = form
    }
    const values = Object.values(forms)
    if (values.length === 0) throw new GlossaryProblem('a term needs at least one language')
    const id = typeof item.id === 'string' && /^[\w-]{1,64}$/.test(item.id) ? item.id : randomUUID()
    for (const [lang, form] of Object.entries(forms)) {
      const key = `${lang}:${normal(form)}`
      if (seen.has(key) && seen.get(key) !== id) throw new GlossaryProblem(`"${form}" is in the glossary twice`)
      seen.set(key, id)
    }
    const note = typeof item.note === 'string' ? item.note.trim() : ''
    if (Array.from(note).length > MAX_NOTE) throw new GlossaryProblem(`a note must be at most ${MAX_NOTE} characters`)
    terms.push({ id, forms, note, ...(item.from === 'memory' ? { from: 'memory' as const } : {}) })
  }
  store()
    .prepare('INSERT INTO glossaries (workspace_id, terms, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET terms = excluded.terms, updated_at = excluded.updated_at')
    .run(workspaceId, JSON.stringify(terms), Date.now())
  return terms
}

const normal = (text: string) => text.normalize('NFC').toLowerCase()

/** Whether two terms share a form in some language, so they name the same thing. */
export const sameForm = (a: Pick<Term, 'forms'>, b: Pick<Term, 'forms'>): boolean =>
  LANGS.some((lang) => a.forms[lang] !== undefined && b.forms[lang] !== undefined && normal(a.forms[lang]) === normal(b.forms[lang]))

/** The terms a text uses, in any of their forms. */
export function termsIn(terms: Term[], text: string): Term[] {
  const haystack = normal(text)
  return terms.filter((term) => Object.values(term.forms).some((form) => form && haystack.includes(normal(form))))
}

/** One line per term, such as "Giám đốc (vi) = 总监 (zh) = Director (en): signs contracts". */
export function glossaryLines(terms: Term[]): string {
  return terms
    .map((term) => {
      const forms = LANGS.filter((lang) => term.forms[lang]).map((lang) => `${term.forms[lang]} (${lang})`)
      return `- ${forms.join(' = ')}${term.note ? `: ${term.note}` : ''}`
    })
    .join('\n')
}

/** Changes whenever these terms do, so a translation made with an older glossary is made again. */
export function termsKey(terms: Term[]): string {
  if (terms.length === 0) return ''
  const sorted = [...terms].sort((a, b) => a.id.localeCompare(b.id)).map((term) => [term.id, term.forms])
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 16)
}

export function workspaceOfSpace(spaceId: string | null | undefined): number | null {
  if (!spaceId) return null
  const row = db().prepare('SELECT workspace_id FROM spaces WHERE id = ?').get(spaceId) as { workspace_id: number } | undefined
  return row?.workspace_id ?? null
}
