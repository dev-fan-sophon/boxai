import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-translate-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const { languageOf, parseTranslations, translateTexts } = await import('./translate.ts')

test('a text’s language comes from its letters, so text already in the reader’s language is never sent to the model', async () => {
  const cases: [string, string][] = [
    ['Dạ em xem rồi, chứng từ đủ', 'vi'],
    ['Le contrat est signé pour une année', 'fr'],
    ['请帮我核对这笔预支款', 'zh'],
    ['契約書を確認してください', 'ja'],
    ['Проверьте договор', 'ru'],
    ['Please check the advance', 'en'],
    ['@eboxt2 3.000.000 https://you-box.com', ''],
    ['Café', 'en'],
  ]
  for (const [text, lang] of cases) assert.equal(languageOf(text), lang, text)
  // Same language or nothing to translate: answered without any model call (none is reachable here).
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026', '@an'], 'vi'), { texts: [null, null, null], failed: [] })
  // A text that needs a model nobody can reach is reported as failed, so the reader can retry; it is not cached as "no translation".
  process.env.EBOX_TRANSLATE_MODEL = process.env.EBOX_TRANSLATE_FALLBACK = 'nonexistent'
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026'], 'en'), { texts: [null, null], failed: [0] })
})

test('only a JSON array of strings of the same length is taken from the model', () => {
  assert.deepEqual(parseTranslations('```json\n["một", "hai"]\n```', 2), ['một', 'hai'])
  assert.equal(parseTranslations('["một"]', 2), null, 'a missing item would shift every translation')
  assert.equal(parseTranslations('["một", 2]', 2), null)
  assert.equal(parseTranslations('Sorry, I cannot', 1), null)
})
