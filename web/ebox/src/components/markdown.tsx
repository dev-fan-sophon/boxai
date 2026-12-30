import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'

const LAYOUT = /<\/?(?:box|row|col|column|text|title|divider|spacer|badge|card|caption)(?:\s[^<>]*)?\/?>/gi
const CITATION = /\ue200[^\ue201]*\ue201|[\ue200-\ue20f]|\s*(?:file)?cite(?:turn\d+(?:[a-z]+\d+)*)+/g

/**
 * An answer without what the model writes for another app: citation codes, and layout tags whose
 * words are kept. Code stays as it is.
 */
export function withoutStrayMarkup(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/)
    .map((part, index) => {
      if (index % 2) return part
      return part
        .replace(CITATION, '')
        // A label and its value share a line; every other tagged line stands alone. Lines without a tag, such as a table's, stay.
        .replace(/<row(?:\s[^<>]*)?>([\s\S]*?)<\/row>/gi, (_, row: string) => `<text>${row.replace(LAYOUT, '').trim().replace(/\s*\n\s*/g, ' ')}</text>`)
        .split('\n')
        .map((line) => (line.search(LAYOUT) === -1 ? line : `\n${line.replace(LAYOUT, '').trim()}\n`))
        .join('\n')
    })
    .join('')
}

/** Model output as Markdown. Raw HTML stays text; links open in a new tab; **bold** works beside Chinese punctuation. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className='prose-agent'>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkCjkFriendly]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target='_blank' rel='noopener noreferrer'>
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
