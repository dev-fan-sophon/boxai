import assert from 'node:assert/strict'
import { test } from 'node:test'

import { expandQuery, lawArticle, searchLaw } from './law.ts'

const top = (query: string) => searchLaw(query, 3).map((hit) => `${hit.law_id}#${hit.number}`)

test('an employment contract question stays with the Labour Code, a deal goes to contract law', () => {
  assert.ok(expandQuery('employment contract types').expanded.includes('hợp đồng lao động'))
  assert.ok(expandQuery('劳动合同期限').expanded.includes('hợp đồng lao động'))
  const deal = expandQuery('contract breach penalty with a supplier').expanded
  assert.ok(deal.includes('hợp đồng'))
  assert.ok(!deal.includes('hợp đồng lao động'))
  assert.equal(top('contract breach penalty cap')[0], 'tm-2005#301')
})

test('"fire" means dismissal unless it is about fire safety', () => {
  assert.ok(expandQuery('how to fire an employee for misconduct').expanded.includes('chấm dứt hợp đồng lao động sa thải'))
  assert.deepEqual(expandQuery('fire safety inspection').expanded, ['phòng cháy chữa cháy'])
})

test('labour questions still find their articles in the wider corpus', () => {
  assert.equal(top('thử việc bao lâu')[0], 'blld-2019#25')
  assert.equal(top('severance pay')[0], 'blld-2019#46')
  assert.equal(top('年假几天')[0], 'blld-2019#113')
})

test('legal words that fold to common syllables stay searchable', () => {
  // "thị thực" and "cổ đông" fold to "thi thuc" and "co dong"; "thi" and "co" were once stop words.
  assert.ok(top('签证').every((hit) => hit.startsWith('nnn-2014#')))
  assert.equal(top('thời hạn thẻ tạm trú')[0], 'nnn-2014#38')
})

test('a question the texts do not cover finds nothing or only weak matches', () => {
  assert.deepEqual(searchLaw('商标注册'), [])
  assert.ok(Math.max(...searchLaw('bằng sáng chế', 3).map((hit) => hit.coverage)) < 0.4)
  assert.ok(searchLaw('VAT rate', 3).some((hit) => hit.coverage >= 0.4))
})

test('articles numbered with a letter can be read', () => {
  assert.equal(lawArticle('nnn-2014', 'Điều 16a')?.title, 'Thủ tục cấp thị thực điện tử theo đề nghị của người nước ngoài')
})
