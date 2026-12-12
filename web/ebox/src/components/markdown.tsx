import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'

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
