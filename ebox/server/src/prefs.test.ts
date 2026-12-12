import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-prefs-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { inQuietHours, prefsOf, setPrefs } = await import('./prefs.ts')

test('saving one preference keeps the others, and invalid values are ignored', () => {
  // A theme saved before any language is chosen leaves the language unchosen.
  assert.equal(setPrefs(7, { theme: 'dark' }).lang, null)
  setPrefs(7, { lang: 'vi', translate: false, notify: { mention: false }, quiet: { on: true, from: 22, to: 7 } })
  const saved = setPrefs(7, { compact: true, theme: 'neon', timezone: 'Mars/Base', quiet: { from: 25 }, notify: { box: 'no' } })
  assert.equal(saved.lang, 'vi')
  assert.equal(saved.translate, false)
  assert.equal(saved.theme, 'dark')
  assert.equal(saved.compact, true)
  assert.equal(saved.timezone, null)
  assert.deepEqual(saved.notify, { done: true, mention: false, box: true, due: true })
  assert.deepEqual(saved.quiet, { on: true, from: 22, to: 7 })
  assert.deepEqual(prefsOf(7), saved)
})

test('quiet hours are read on the person’s own clock and may cross midnight', () => {
  const prefs = setPrefs(8, { timezone: 'Asia/Ho_Chi_Minh', quiet: { on: true, from: 22, to: 7 } })
  // 15:30 UTC is 22:30 in Hanoi (quiet); 01:00 UTC is 08:00 (awake); 23:30 UTC is 06:30 (still quiet).
  assert.equal(inQuietHours(prefs, Date.UTC(2026, 11, 12, 15, 30)), true)
  assert.equal(inQuietHours(prefs, Date.UTC(2026, 11, 12, 1, 0)), false)
  assert.equal(inQuietHours(prefs, Date.UTC(2026, 11, 12, 23, 30)), true)
  // The same moment in Paris is 16:30: not quiet there.
  assert.equal(inQuietHours({ ...prefs, timezone: 'Europe/Paris' }, Date.UTC(2026, 11, 12, 15, 30)), false)
  assert.equal(inQuietHours({ ...prefs, quiet: { ...prefs.quiet, on: false } }, Date.UTC(2026, 11, 12, 15, 30)), false)
})
