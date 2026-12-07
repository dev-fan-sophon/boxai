import { describe, expect, it } from 'vitest'

import type { Message } from '../../types'
import {
  formatConversationMarkdown,
  sanitizeMarkdownFilename,
} from './export-markdown'

describe('export-markdown', () => {
  it('formats metadata, active versions, attachments, and code blocks cleanly', () => {
    const messages: Message[] = [
      {
        key: 'm1',
        from: 'user',
        versions: [{ id: 'v1', content: 'How do I hash in Go?' }],
        attachments: [
          {
            id: 'a1',
            kind: 'document',
            name: 'notes.txt',
            mimeType: 'text/plain',
            text: 'hello',
          },
        ],
      },
      {
        key: 'm2',
        from: 'assistant',
        model: 'gpt-5',
        activeVersion: 0,
        versions: [
          {
            id: 'v2a',
            content: 'Use `crypto/sha256`:\n\n```go\nsha256.Sum256(b)\n```',
          },
          { id: 'v2b', content: 'Ignored newer draft' },
        ],
      },
      {
        key: 'm3',
        from: 'assistant',
        modelChangeFrom: 'a',
        modelChangeTo: 'b',
        versions: [{ id: 'v3', content: '' }],
      },
      {
        key: 'm4',
        from: 'assistant',
        versions: [{ id: 'v4', content: '   ' }],
      },
    ]

    const md = formatConversationMarkdown({
      title: 'Go Hashing Help',
      model: 'gpt-5',
      messages,
      exportedAt: Date.UTC(2026, 0, 15, 10, 30, 0),
    })

    expect(md).toContain('# Go Hashing Help')
    expect(md).toContain('- **Model:** gpt-5')
    expect(md).toContain('- **Exported:** 2026-01-15T10:30:00.000Z')
    expect(md).toContain('## User')
    expect(md).toContain('> Attachments: notes.txt')
    expect(md).toContain('## Assistant (gpt-5)')
    expect(md).toContain('```go\nsha256.Sum256(b)\n```')
    expect(md).not.toContain('Ignored newer draft')
  })

  it('sanitizes markdown filenames cleanly', () => {
    expect(sanitizeMarkdownFilename('  API Design / v2?  ')).toBe(
      'api-design-v2.md'
    )
    expect(sanitizeMarkdownFilename('')).toBe('boxai-chat.md')
  })
})
