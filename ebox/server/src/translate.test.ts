import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-translate-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.GATEWAY_BASE_URL = 'http://127.0.0.1:1'
const { languageOf, parseTranslations, translateTexts } = await import('./translate.ts')

test('a text’s language comes from its letters, so text already in the reader’s language is never sent to the model', async () => {
  const cases: [string, string][] = [
    ['Dạ em xem rồi, chứng từ đủ', 'vi'],
    ['Xin chào', 'vi'],
    ['Báo giá', 'vi'],
    ['Chào anh', 'vi'],
    ['XIN CHÀO'.normalize('NFD'), 'vi'],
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
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026', '@an'], 'vi'), { texts: [null, null, null], failed: [], check: [] })
  // A text that needs a model nobody can reach is reported as failed, so the reader can retry; it is not cached as "no translation".
  process.env.EBOX_SMALL_MODEL = process.env.EBOX_SMALL_MODEL_BACKUP = 'nonexistent'
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', '12/12/2026'], 'en'), { texts: [null, null], failed: [0], check: [] })
})

test('the same words back in their own language are not a translation', async () => {
  const { translated } = await import('./translate.ts')
  assert.equal(translated('@eboxt2 付款后请上传回单', '@eboxt2 付款后请上传回单', 'vi'), false)
  assert.equal(translated('付款后请上传回单', '付款后，请上传回单。', 'vi'), false, 'reworded but still Chinese')
  assert.equal(translated('付款后请上传回单', 'Sau khi thanh toán, vui lòng tải biên lai lên', 'vi'), true)
  assert.equal(translated('Dạ em xem rồi', '', 'en'), false)
  assert.equal(translated('招聘5名本地籍销售', 'Tuyển 5 nhân viên销售 địa phương', 'vi'), false, 'one word was left in Chinese')
  assert.equal(translated('请林岚付款后上传回单', 'Nhờ 林岚 tải biên lai lên sau khi thanh toán', 'vi'), true, 'a name stays as written')
  assert.equal(translated('招聘', '採用', 'ja'), true, 'a Japanese label can be kanji only')
  assert.equal(translated('付款后请上传回单', '付款之后请上传回单', 'ja'), false, 'a Chinese sentence is not Japanese')
  assert.equal(translated('Administrative services', 'Services administratifs', 'fr'), true, 'French without accents')
  assert.equal(translated('Local & foreign payroll and PIT', 'Local and foreign payroll, PIT', 'fr'), false, 'reworded but still English')
})

test('a built-in desk’s name reads as agreed in Vietnamese, English and Chinese without a model', async () => {
  const { SPACE_TEMPLATES } = await import('./templates.ts')
  const { name } = SPACE_TEMPLATES.find((template) => template.id === 'payroll')!
  // The models set above cannot be reached, so any call would come back as failed.
  assert.deepEqual(await translateTexts(1, [name.zh], 'vi'), { texts: [name.vi], failed: [], check: [] })
  assert.deepEqual(await translateTexts(1, [name.vi], 'en'), { texts: [name.en], failed: [], check: [] })
  // An example's amount is written each language's way: a model copied 1500 万 into French and Russian.
  assert.deepEqual((await translateTexts(1, ['买 10 把办公椅，大约 1500 万'], 'fr')).texts, ['Acheter 10 chaises de bureau, environ 15 millions de dongs'])
  // Asked only for what is known, a new text is left for later instead of holding the name back.
  assert.deepEqual(await translateTexts(1, ['Dạ em xem rồi', name.vi], 'en', null, true), { texts: [null, name.en], failed: [], check: [], later: [0] })
})

test('a translation is marked only when an amount or reference number differs', async () => {
  const { sameFigures } = await import('./translate.ts')
  const source = 'Hóa đơn 0001234 cho PO-2026-118: 22.680.000 đ, thanh toán ngày 18/12'
  const valid = 'Invoice 0001234 for PO-2026-118: 22,680,000 đ, payment on December 18'
  assert.ok(sameFigures(source, valid), 'separators and date wording are the language’s own')
  assert.ok(sameFigures('请在周五下午 5 点前上传 PO-2026-118 的送货单', 'Please upload the delivery note for PO-2026-118 before 5:00 pm on Friday'), 'word order')
  for (const [before, after] of [
    ['22,680,000', '2,268,000'], ['22,680,000', '22.86 million'], ['0001234', '001234'], ['PO-2026-118', 'PO-2026-119'], [' for PO-2026-118', ''],
  ] as const) assert.equal(sameFigures(source, valid.replace(before, after)), false, before)
  for (const [before, after] of [
    ['Ngân sách 40 triệu đồng', '预算4000万越南盾'],
    ['Quỹ lương 1,267 tỷ, thưởng 500 nghìn', '工资总额12.67亿，奖金50万'],
    ['Từ 500-800 triệu', '5亿-8亿'],
    ['15 million dong', '15 triệu đồng'],
    ['1,500 million', '1,5 tỷ'],
  ] as const) assert.ok(sameFigures(before, after), `${before}: one amount, written each language’s way`)
  assert.equal(sameFigures('Hợp đồng 5 tỷ', '合同5亿'), false, 'a tenth of the amount')
  assert.equal(sameFigures('500 VND và 500 VND', '500 VND'), false, 'a repeated amount that went missing')
})

test('an amount counted in ten thousands is written out for readers whose language has no such unit', async () => {
  const { sameFigures, translated, writtenOut } = await import('./translate.ts')
  const cases = [
    ['预算：4,000万越南盾', 'vi', '预算：40.000.000 越南盾'],
    ['PO 指 2000 万盾以上的采购单', 'en', 'PO 指 20,000,000 盾以上的采购单'],
    ['应发 1.267 亿', 'vi', '应发 126.700.000'],
    ['大约 1.26 亿，三天内付', 'vi', '大约 126.000.000，三天内付'],
    ['每批 500-800万', 'en', '每批 5,000,000-8,000,000'],
    ['共3千万盾', 'vi', '共30.000.000 盾'],
    ['共 1.500万盾', 'vi', '共 1.500万盾'],
    ['1万2千件', 'vi', '1万2千件'],
    ['预算4000万', 'ja', '预算4000万'],
  ] as const
  for (const [text, lang, expected] of cases) assert.equal(writtenOut(text, lang), expected, text)
  assert.equal(translated('预算 40.000.000 越南盾', 'Ngân sách 4,000万越南盾', 'vi'), false)
  assert.equal(translated('采购单 20.000.000 盾', 'Đơn mua 2000 vạn đồng', 'vi'), false)
  assert.ok(sameFigures('预算 40,000,000 盾', 'Budget : 40 000 000 dongs'))
})

test('a translation may not name a month the original does not', async (t) => {
  const { addsMonth } = await import('./translate.ts')
  const day = 'Dạ, em sẽ thu đủ phiếu tăng ca trước thứ Hai ngày 28.'
  for (const [text, output] of [
    [day, '好的，我会在1月28日星期一之前收齐加班单。'], [day, '好的，我会在十二月二十八日之前收齐。'], [day, 'I will collect them before Monday, December 28.'],
    [day, 'Je les aurai avant le 28 mars.'], [day, 'Соберу до 28 мая.'], ['28号之前收齐', 'Thu đủ trước ngày 28/12'], ['12月的单子28号前收齐', 'Thu đủ phiếu tháng 12 trước 28 tháng 1'],
  ] as const) assert.equal(addsMonth(text, output), true, output)
  for (const [text, output] of [
    [day, '好的，我会在28号星期一之前收齐加班单。'], [day, 'I may collect them by Monday the 28th.'], ['Hạn 28/12', '截止12月28日'], ['Bắt đầu từ T3', 'Starting in March'],
    ['Họp tháng mười hai', '十二月开会'], ['十到十二月', 'từ tháng 10 đến tháng 12'], ['2026-03-15 到期', 'Expires on 15 March 2026'], ['每月开会两次', 'Họp mỗi tháng hai lần'],
    ['试用期三个月', 'Thử việc ba tháng'], ['Tháng Giêng nghỉ Tết', '正月放假'], ['崔月俊的报价', 'Báo giá của 崔月俊'], ['五月', 'May 2026'], ['这个月 28 号', 'Ngày 28 tháng này'], ['请上前', 'March forward'],
  ] as const) assert.equal(addsMonth(text, output), false, output)

  const good = '好的，我会在28号星期一之前收齐加班单。'
  let replies = [['好的，我会在1月28日星期一之前收齐加班单。'], [good]]
  const fetch = t.mock.method(globalThis, 'fetch', async () => modelResponse(replies.length > 1 ? replies.shift()! : replies[0]!))
  assert.deepEqual(await translateTexts(1, [day], 'zh'), { texts: [good], failed: [], check: [] })
  assert.equal(fetch.mock.callCount(), 2, 'the fallback model is asked')
  replies = [['1月30日截止。']]
  assert.deepEqual(await translateTexts(1, ['Hạn chót là ngày 30.'], 'zh'), { texts: [null], failed: [0], check: [] }, 'the original shows rather than a wrong date')
})

function modelResponse(outputs: string[]) {
  const chunk = { choices: [{ index: 0, delta: { role: 'assistant', content: JSON.stringify(outputs) }, finish_reason: 'stop' }] }
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
}

test('readers asking at once share one call; a changed amount is retried, then shown marked instead of failing', async (t) => {
  const invoice = 'Báo giá 500 VND'
  const valid = 'Quote 500 VND'
  // One reply per model call; the last one repeats.
  let replies = [['Quote 50 VND', 'Hello'], [valid]]
  const fetch = t.mock.method(globalThis, 'fetch', async () => modelResponse(replies.length > 1 ? replies.shift()! : replies[0]!))
  const [first, second] = await Promise.all([
    translateTexts(1, [invoice, 'Xin chào', invoice], 'en'),
    translateTexts(2, [invoice], 'en'),
  ])
  assert.deepEqual(first, { texts: [valid, 'Hello', valid], failed: [], check: [] })
  assert.deepEqual(second, { texts: [valid], failed: [], check: [] })
  assert.equal(fetch.mock.callCount(), 2, 'the fallback model is asked only for the text whose amount changed')
  const bill = 'Hóa đơn 700 VND'
  replies = [['Invoice 70 VND'], ['Invoice 7 VND']]
  const marked = { texts: ['Invoice 70 VND'], failed: [], check: [0] }
  assert.deepEqual(await translateTexts(1, [bill], 'en'), marked)
  assert.equal(fetch.mock.callCount(), 4)
  assert.deepEqual(await translateTexts(2, [bill], 'en'), marked, 'kept with its mark, not billed again')
  assert.equal(fetch.mock.callCount(), 4)
})

test('a name both models leave as written is shown as it is, without an error or another call', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => modelResponse(['Hòa Phát']))
  const kept = { texts: [null], failed: [], check: [] }
  assert.deepEqual(await translateTexts(1, ['Hòa Phát'], 'zh'), kept)
  assert.equal(fetch.mock.callCount(), 2, 'the fallback model is asked before the name is kept')
  assert.deepEqual(await translateTexts(2, ['Hòa Phát'], 'zh'), kept)
  assert.equal(fetch.mock.callCount(), 2)
  const sentence = 'Vui lòng gửi báo giá của nhà cung cấp trước thứ Sáu tuần này nhé'
  fetch.mock.mockImplementation(async () => modelResponse([sentence]))
  assert.deepEqual(await translateTexts(1, [sentence], 'zh'), { texts: [null], failed: [0], check: [] }, 'a sentence left untranslated still fails')
})

test('whole lines in another language are translated in a text mostly in the reader’s own; names and table cells are not', async (t) => {
  const { sourceFor } = await import('./translate.ts')
  const ask = '@Alex — Please provide the following for #6 (2027 Accounting Software Licence Renewal):\n- **Amount (VND):** Total renewal cost for 2027.\n- **Quote:** Upload the supplier’s official quotation.'
  const mixed = `林岚，收到。#6 当前处于「待审批」，我会在收到补充资料后提交台账更新建议。\n\n${ask}`
  assert.equal(sourceFor(mixed, 'en'), 'zh', 'the English reader has two Chinese sentences to read')
  assert.equal(sourceFor(mixed, 'zh'), 'en')
  assert.equal(sourceFor(mixed, 'vi'), 'en')
  const names = `${ask}\n- Supplier: Công ty TNHH Thang máy Hải Phòng\n| 备注 | 请在周五前把三家供应商的报价单发给采购部门审核 |`
  assert.equal(sourceFor(names, 'en'), '', 'one company name and a table row are not prose to translate')

  const english = `Lin Lan, received. #6 is now at “To approve”; I will propose the tracker update once the missing documents arrive.\n\n${ask}`
  let replies = [[mixed.replace('林岚，收到。', 'Lin Lan, received.')], [english]]
  const fetch = t.mock.method(globalThis, 'fetch', async () => modelResponse(replies.length > 1 ? replies.shift()! : replies[0]!))
  assert.deepEqual(await translateTexts(1, [mixed], 'en'), { texts: [english], failed: [], check: [] })
  assert.equal(fetch.mock.callCount(), 2, 'a reply that left a Chinese sentence is asked again')

  const kept = `${ask}\n- 海防越骏电梯维保有限公司\n- 海防市安盛办公用品贸易有限公司`
  assert.equal(sourceFor(kept, 'en'), 'zh')
  replies = [[kept]]
  assert.deepEqual(await translateTexts(1, [kept], 'en'), { texts: [null], failed: [], check: [] }, 'both models keep the names: nothing failed')
  assert.equal(fetch.mock.callCount(), 4)
  assert.deepEqual(await translateTexts(2, [kept], 'en'), { texts: [null], failed: [], check: [] })
  assert.equal(fetch.mock.callCount(), 4, 'and it is not asked again')
})

test('a glossary note edit invalidates a cached translation even when the forms stay the same', async (t) => {
  const { setGlossary } = await import('./glossary.ts')
  const [term] = setGlossary(72, [{ forms: { vi: 'Báo giá', en: 'Quote' }, note: 'noun' }])
  const fetch = t.mock.method(globalThis, 'fetch', async () => modelResponse(['Quote']))
  const read = () => translateTexts(1, ['Báo giá'], 'en', 72)
  assert.deepEqual((await read()).texts, ['Quote'])
  setGlossary(72, [term, { forms: { vi: 'Kho' } }])
  assert.deepEqual((await read()).texts, ['Quote'])
  assert.equal(fetch.mock.callCount(), 1)
  setGlossary(72, [{ ...term, note: 'verb' }])
  assert.deepEqual((await read()).texts, ['Quote'])
  assert.equal(fetch.mock.callCount(), 2)
})

test('a glossary term without a form in the reader’s language is not sent, unless it is a name with one form', async (t) => {
  const { setGlossary } = await import('./glossary.ts')
  setGlossary(73, [{ forms: { zh: '报价单', en: 'Quotation' } }, { forms: { zh: '海防越骏' } }])
  const sent: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: Request | string | URL, init?: RequestInit) => {
    sent.push(init?.body ? String(init.body) : await (input as Request).clone().text())
    return modelResponse(['Veuillez envoyer le devis de 海防越骏 avant vendredi'])
  })
  assert.deepEqual((await translateTexts(1, ['请在周五前发送海防越骏的报价单'], 'fr', 73)).texts, ['Veuillez envoyer le devis de 海防越骏 avant vendredi'])
  assert.doesNotMatch(sent[0]!, /Quotation/, 'the model would copy the English form')
  assert.match(sent[0]!, /海防越骏 \(zh\)/)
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

test('a translation refused for lack of balance says why and does not try the second model', async (t) => {
  process.env.EBOX_SMALL_MODEL = 'first'
  process.env.EBOX_SMALL_MODEL_BACKUP = 'second'
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'You have reached your monthly limit in this team.', type: 'boxai_error', code: 'team_member_limit_exceeded' } }, { status: 403 })
  )
  assert.deepEqual(await translateTexts(1, ['Hợp đồng thuê kho đã ký'], 'en'), { texts: [null], failed: [0], check: [], problem: 'member_limit' })
  assert.equal(fetch.mock.callCount(), 1)
})
