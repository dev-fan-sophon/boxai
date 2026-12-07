import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Response } from './response'
import { splitMarkdownChunks } from './response-content'

describe('splitMarkdownChunks', () => {
  it('never splits inside an open fenced code block', () => {
    const codeLines = Array.from(
      { length: 400 },
      (_, i) => `const value${i} = ${i}\n`
    ).join('\n')
    const doc = [
      '## Code Example',
      '',
      '```ts',
      codeLines,
      '```',
      '',
      'After fence paragraph.',
    ].join('\n')

    const chunks = splitMarkdownChunks(doc, 1000)
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    for (const chunk of chunks) {
      const fenceToggles = chunk
        .split('\n')
        .filter((line) => line.trimStart().startsWith('```')).length
      expect(fenceToggles % 2).toBe(0)
    }
  })
})

describe('Response long markdown rendering', () => {
  it('keeps markdown formatting for responses longer than 20,000 characters', () => {
    const filler = 'A detailed technical explanation paragraph. '.repeat(30)
    const sections = Array.from({ length: 24 }, (_, idx) => {
      return `## Section ${idx + 1}\n\n${filler}\n\n- Item **bold** ${idx + 1}`
    })
    const longMarkdown = sections.join('\n\n')
    expect(longMarkdown.length).toBeGreaterThan(25_000)

    const html = renderToStaticMarkup(<Response>{longMarkdown}</Response>)
    expect(html).toContain('<h2')
    expect(html).toContain('Section 1')
    expect(html).toContain('Section 24')
    expect(html).toContain('>bold</strong>')
    expect(html).toContain('<ul')
  })
})
