'use client'

import { Fragment, memo, useMemo } from 'react'
import { getMarkdown, parseMarkdownToStructure } from 'stream-markdown-parser'

import { cn } from '@/lib/utils'

import {
  getMarkdownContent,
  parseResponseContent,
  splitMarkdownChunks,
} from './response-content'
import {
  renderResponseFootnotes,
  renderResponseNodes,
} from './response-renderer'
import type { ResponseProps } from './response-types'

const markdown = getMarkdown('new-api-response')
const MAX_CHUNK_MARKDOWN_CHARS = 16_000
const MAX_SINGLE_UNSPLIT_BLOCK_CHARS = 64_000

export const Response = memo((props: ResponseProps) => {
  const content = getMarkdownContent(props.children)
  const isFinal = props.final ?? true
  const parsedChunks = useMemo(() => {
    const chunks = splitMarkdownChunks(content, MAX_CHUNK_MARKDOWN_CHARS)
    let offset = 0
    return chunks.map((chunk, index) => {
      const key = `chunk-${offset}-${chunk.length}`
      offset += chunk.length
      if (chunk.length > MAX_SINGLE_UNSPLIT_BLOCK_CHARS) {
        return { key, rawFallback: chunk, bodyNodes: [], footnotes: [] }
      }
      const chunkFinal = index < chunks.length - 1 ? true : isFinal
      const nodes = parseMarkdownToStructure(chunk, markdown, {
        final: chunkFinal,
        validateLink: markdown.options.validateLink,
      })
      return {
        key,
        rawFallback: null as string | null,
        ...parseResponseContent(nodes),
      }
    })
  }, [content, isFinal])

  const allFootnotes = useMemo(
    () => parsedChunks.flatMap((chunk) => chunk.footnotes),
    [parsedChunks]
  )
  const footnotes = renderResponseFootnotes(allFootnotes, isFinal)

  return (
    <div
      className={cn(
        'size-full min-w-0 text-pretty [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        props.className
      )}
    >
      {parsedChunks.map((chunk, index) => {
        if (chunk.rawFallback !== null) {
          return (
            <div key={`raw-${chunk.key}`} className='whitespace-pre-wrap'>
              {chunk.rawFallback}
            </div>
          )
        }
        const chunkFinal = index < parsedChunks.length - 1 ? true : isFinal
        return (
          <Fragment key={chunk.key}>
            {chunk.bodyNodes.length > 0
              ? renderResponseNodes(chunk.bodyNodes, chunkFinal)
              : null}
          </Fragment>
        )
      })}
      {footnotes}
    </div>
  )
})

Response.displayName = 'Response'
