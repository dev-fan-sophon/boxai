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
    ['付款单号（Phiếu chi）请在周五前处理，按 Điều 3 执行', 'zh'],
    ['Please ask Nguyễn Văn An to sign the contract today', 'en'],
    ['Đề nghị tạm ứng cho chuyến công tác Hà Nội (business trip)', 'vi'],
    ['Phiếu chi', 'vi'],
  ]
  for (const [text, lang] of cases) assert.equal(languageOf(text), lang, text)
  // Same language or nothing to translate: answered without any model call (none is reachable here).
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026', '@an'], 'vi'), { texts: [null, null, null], failed: [] })
  // A text that needs a model nobody can reach is reported as failed, so the reader can retry; it is not cached as "no translation".
  process.env.EBOX_TRANSLATE_MODEL = process.env.EBOX_TRANSLATE_FALLBACK = 'nonexistent'
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026'], 'en'), { texts: [null, null], failed: [0] })
})

test('the same words back in their own language are not a translation', async () => {
  const { translated } = await import('./translate.ts')
  assert.equal(translated('@eboxt2 付款后请上传回单', '@eboxt2 付款后请上传回单', 'zh'), false)
  assert.equal(translated('付款后请上传回单', '付款后，请上传回单。', 'zh'), false, 'reworded but still Chinese')
  assert.equal(translated('付款后请上传回单', 'Sau khi thanh toán, vui lòng tải biên lai lên', 'zh'), true)
  assert.equal(translated('Dạ em xem rồi', '', 'vi'), false)
})

test('only a JSON array of strings of the same length is taken from the model', () => {
  assert.deepEqual(parseTranslations('```json\n["một", "hai"]\n```', 2), ['một', 'hai'])
  assert.equal(parseTranslations('["một"]', 2), null, 'a missing item would shift every translation')
  assert.equal(parseTranslations('["một", 2]', 2), null)
  assert.equal(parseTranslations('Sorry, I cannot', 1), null)
})

test('the glossary: one form per language, found in any form, and a changed term changes the translation key', async () => {
  const glossary = await import('./glossary.ts')
  const terms = glossary.setGlossary(70, [
    { forms: { vi: 'Giám đốc', zh: '总监', en: 'Director' }, note: 'signs contracts' },
    { forms: { vi: 'Tạm ứng', zh: '预支款' } },
  ])
  assert.throws(() => glossary.setGlossary(70, [{ forms: { vi: 'Kho' } }, { forms: { vi: 'kho', zh: '仓' } }]), glossary.GlossaryProblem, 'one word, two meanings')
  assert.throws(() => glossary.setGlossary(70, [{ forms: {} }]), glossary.GlossaryProblem)
  assert.deepEqual(glossary.teamGlossary(70), terms, 'a refused edit leaves the glossary as it was')
  assert.deepEqual(glossary.teamGlossary(71), [], 'teams keep their own')
  const used = glossary.termsIn(terms, 'Phiếu TẠM ỨNG đã được giám đốc duyệt')
  assert.deepEqual(used.map((term) => term.forms.zh), ['总监', '预支款'], 'found whatever the case')
  assert.deepEqual(glossary.termsIn(terms, '请总监审批'), [terms[0]], 'found in another language’s form')
  assert.match(glossary.glossaryLines(used), /Director \(en\) = Giám đốc \(vi\) = 总监 \(zh\): signs contracts/)
  const before = glossary.termsKey(used)
  const edited = glossary.setGlossary(70, [{ ...terms[0]!, forms: { ...terms[0]!.forms, zh: '总经理' } }, terms[1]])
  assert.notEqual(glossary.termsKey(glossary.termsIn(edited, 'giám đốc tạm ứng')), before, 'a new form makes the old translation stale')
  assert.equal(glossary.termsKey([]), '', 'text without terms keeps its translation')
})
