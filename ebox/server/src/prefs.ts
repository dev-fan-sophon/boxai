import { db } from './store.ts'

/**
 * What each person chose for Ebox: the language they read in, how it looks,
 * the model new tasks start on, and which pushes reach them when. The
 * gateway keeps who they are (name, email, Passkey, 2FA); Ebox keeps only
 * what its own pages and pushes need.
 */

export const LANGUAGES = ['en', 'vi', 'zh', 'fr', 'ru', 'ja'] as const
export type Language = (typeof LANGUAGES)[number]
export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)

/** The pushes someone can turn off one by one. */
export const PUSH_KINDS = ['done', 'mention', 'box', 'due'] as const
export type PushKind = (typeof PUSH_KINDS)[number]

export type Prefs = {
  lang: Language | null
  translate: boolean
  theme: 'system' | 'light' | 'dark'
  reduce_motion: boolean
  compact: boolean
  /** An IANA zone such as Asia/Ho_Chi_Minh; null follows the device. */
  timezone: string | null
  model: string | null
  notify: Record<PushKind, boolean>
  /** Hours 0–23 in `timezone`; pushes wait out the span from `from` up to `to`. */
  quiet: { on: boolean; from: number; to: number }
}

const DEFAULTS: Omit<Prefs, 'lang' | 'translate'> = {
  theme: 'system',
  reduce_motion: false,
  compact: false,
  timezone: null,
  model: null,
  notify: { done: true, mention: true, box: true, due: true },
  quiet: { on: false, from: 22, to: 7 },
}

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
  `)
  const columns = database.prepare('PRAGMA table_info(user_prefs)').all() as { name: string }[]
  if (!columns.some((column) => column.name === 'settings')) database.exec("ALTER TABLE user_prefs ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'")
  ready = true
  return database
}

export const isTimezone = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 64) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}
const isHour = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 23

/** Keeps the fields of `input` that are valid, over `base`; anything else is ignored. */
function merge(base: Omit<Prefs, 'lang' | 'translate'>, input: Record<string, unknown>): Omit<Prefs, 'lang' | 'translate'> {
  const next = { ...base, notify: { ...base.notify }, quiet: { ...base.quiet } }
  if (input.theme === 'system' || input.theme === 'light' || input.theme === 'dark') next.theme = input.theme
  if (typeof input.reduce_motion === 'boolean') next.reduce_motion = input.reduce_motion
  if (typeof input.compact === 'boolean') next.compact = input.compact
  if (input.timezone === null || isTimezone(input.timezone)) next.timezone = input.timezone
  if (input.model === null || (typeof input.model === 'string' && input.model.length > 0 && input.model.length <= 128)) next.model = input.model
  const notify = input.notify as Record<string, unknown> | undefined
  if (notify && typeof notify === 'object') {
    for (const kind of PUSH_KINDS) if (typeof notify[kind] === 'boolean') next.notify[kind] = notify[kind] as boolean
  }
  const quiet = input.quiet as Record<string, unknown> | undefined
  if (quiet && typeof quiet === 'object') {
    if (typeof quiet.on === 'boolean') next.quiet.on = quiet.on
    if (isHour(quiet.from)) next.quiet.from = quiet.from
    if (isHour(quiet.to)) next.quiet.to = quiet.to
  }
  return next
}

export function prefsOf(userId: number): Prefs {
  const row = store().prepare('SELECT lang, translate, settings FROM user_prefs WHERE user_id = ?').get(userId) as
    | { lang: string; translate: number; settings: string }
    | undefined
  let saved: Record<string, unknown> = {}
  try {
    saved = JSON.parse(row?.settings ?? '{}') as Record<string, unknown>
  } catch {
    saved = {}
  }
  return {
    lang: row && isLanguage(row.lang) ? row.lang : null,
    translate: row ? row.translate === 1 : true,
    ...merge(DEFAULTS, saved),
  }
}

/** Saves the valid fields of `input` and returns what is now saved. */
export function setPrefs(userId: number, input: Record<string, unknown>): Prefs {
  const current = prefsOf(userId)
  const lang = isLanguage(input.lang) ? input.lang : current.lang
  const translate = typeof input.translate === 'boolean' ? input.translate : current.translate
  const { lang: _lang, translate: _translate, ...rest } = current
  const settings = merge(rest, input)
  store()
    .prepare(
      `INSERT INTO user_prefs (user_id, lang, translate, settings) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET lang = excluded.lang, translate = excluded.translate, settings = excluded.settings`
    )
    .run(userId, lang ?? '', translate ? 1 : 0, JSON.stringify(settings))
  return prefsOf(userId)
}

/** Whether `at` falls in someone's quiet hours, read on their own clock. */
export function inQuietHours(prefs: Prefs, at: number): boolean {
  if (!prefs.quiet.on || prefs.quiet.from === prefs.quiet.to) return false
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: prefs.timezone ?? 'Asia/Ho_Chi_Minh' }).format(at)
  )
  const { from, to } = prefs.quiet
  return from < to ? hour >= from && hour < to : hour >= from || hour < to
}
