import { expect, test } from 'bun:test'

import { withoutStrayMarkup } from '../src/components/markdown'

test('codes and layout tags meant for another app leave an answer, its words and its code do not', () => {
  expect(withoutStrayMarkup('so với thị trường không. citeturn0')).toBe('so với thị trường không.')
  expect(withoutStrayMarkup('Mức lương citeturn0search1 mới')).toBe('Mức lương  mới')
  const table = '| 项目 | 情况 |\n|---|---|\n| 总额 | 已汇总 |'
  const said = withoutStrayMarkup(`<box gap={2}>\n  <row justify="between">\n    <text size="sm">记录数</text>\n    **3人**\n  </row>\n</box>\n\n${table}`)
  expect(said.trim().split(/\n{2,}/)).toEqual(['记录数 **3人**', table])
  expect(withoutStrayMarkup('Use `<box>` when a < b')).toBe('Use `<box>` when a < b')
})
