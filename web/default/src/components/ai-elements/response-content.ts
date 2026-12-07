import type { ReactNode } from 'react'
import type { ParsedNode } from 'stream-markdown-parser'

import { isFootnoteNode } from './response-node-guards'
import type { ParsedResponseContent } from './response-types'

const FENCE_START_PATTERN = /^(`{3,}|~{3,})([^\n]*)$/
const FENCE_END_PATTERN = /^(`{3,}|~{3,})\s*$/
const SECTION_HEADING_PATTERN = /^#{2,6}\s+\d+\.\s+/
const MARKDOWN_EXAMPLE_LANGUAGES = new Set(['markdown', 'md', 'mdx'])

type MarkdownExampleFence = {
  contentLines: string[]
  fenceChar: string
  language: string
  nestedFence: boolean
}

function getFenceRunLength(line: string, fenceChar: string): number {
  let length = 0

  for (const char of line) {
    if (char !== fenceChar) {
      break
    }

    length++
  }

  return length
}

function getMarkdownExampleFenceLength(block: MarkdownExampleFence): number {
  let maxFenceLength = 3

  for (const line of block.contentLines) {
    if (!line.startsWith(block.fenceChar)) {
      continue
    }

    maxFenceLength = Math.max(
      maxFenceLength,
      getFenceRunLength(line, block.fenceChar) + 1
    )
  }

  return maxFenceLength
}

function appendMarkdownExampleFence(
  output: string[],
  block: MarkdownExampleFence
): void {
  const fence = block.fenceChar.repeat(getMarkdownExampleFenceLength(block))

  output.push(`${fence}${block.language}`)
  output.push(...block.contentLines)
  output.push(fence)
}

function normalizeMarkdownExampleFences(input: string): string {
  const lines = input.split('\n')
  const output: string[] = []
  let exampleFence: MarkdownExampleFence | null = null

  for (const line of lines) {
    if (!exampleFence) {
      const match = line.match(FENCE_START_PATTERN)

      if (!match) {
        output.push(line)
        continue
      }

      const language = match[2].trim().toLowerCase()
      if (MARKDOWN_EXAMPLE_LANGUAGES.has(language)) {
        exampleFence = {
          contentLines: [],
          fenceChar: match[1][0],
          language,
          nestedFence: false,
        }
        continue
      }

      output.push(line)
      continue
    }

    if (!exampleFence.nestedFence && SECTION_HEADING_PATTERN.test(line)) {
      appendMarkdownExampleFence(output, exampleFence)
      output.push(line)
      exampleFence = null
      continue
    }

    if (exampleFence.nestedFence && FENCE_END_PATTERN.test(line)) {
      exampleFence.contentLines.push(line)
      exampleFence.nestedFence = false
      continue
    }

    if (
      line.startsWith(exampleFence.fenceChar.repeat(3)) &&
      !FENCE_END_PATTERN.test(line)
    ) {
      exampleFence.contentLines.push(line)
      exampleFence.nestedFence = true
      continue
    }

    if (FENCE_END_PATTERN.test(line)) {
      appendMarkdownExampleFence(output, exampleFence)
      exampleFence = null
      continue
    }

    exampleFence.contentLines.push(line)
  }

  if (exampleFence) {
    appendMarkdownExampleFence(output, exampleFence)
  }

  return output.join('\n')
}

export function stripCustomTags(input: unknown): string {
  if (typeof input !== 'string') {
    return String(input ?? '')
  }

  return input
    .replaceAll(
      /<\/?(conversation|conversationcontent|reasoning|reasoningcontent|reasoningtrigger|sources|sourcescontent|sourcestrigger|branch|branchmessages|branchnext|branchpage|branchprevious|branchselector|message|messagecontent)\b[^>]*>/gi,
      ''
    )
    .replaceAll(/<\/?think\b[^>]*>/gi, '')
}

export function getMarkdownContent(children: ReactNode): string {
  if (Array.isArray(children)) {
    return normalizeMarkdownExampleFences(stripCustomTags(children.join('')))
  }

  return normalizeMarkdownExampleFences(stripCustomTags(children))
}

export function getNodeKey(node: ParsedNode, index: number): string {
  const raw = typeof node.raw === 'string' ? node.raw : ''
  return `${node.type}-${index}-${raw.slice(0, 24)}`
}

export function parseResponseContent(
  nodes: ParsedNode[]
): ParsedResponseContent {
  const footnotes: ParsedResponseContent['footnotes'] = []
  const bodyNodes: ParsedNode[] = []

  for (const node of nodes) {
    if (isFootnoteNode(node)) {
      footnotes.push(node)
      continue
    }

    bodyNodes.push(node)
  }

  return { bodyNodes, footnotes }
}

/**
 * Split long markdown documents on top-level blank lines outside fenced code
 * blocks so large answers keep full markdown rendering instead of falling back
 * to unformatted text.
 */
export function splitMarkdownChunks(
  content: string,
  maxChunkChars = 16_000
): string[] {
  if (content.length <= maxChunkChars) {
    return [content]
  }
  const lines = content.split('\n')
  const chunks: string[] = []
  let current: string[] = []
  let currentChars = 0
  let openFenceChar: string | null = null
  let openFenceLen = 0

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!openFenceChar) {
      const startMatch = trimmed.match(/^(`{3,}|~{3,})/)
      if (startMatch) {
        openFenceChar = startMatch[1][0]
        openFenceLen = startMatch[1].length
      }
    } else if (trimmed.startsWith(openFenceChar.repeat(openFenceLen))) {
      const rest = trimmed.slice(openFenceLen).trim()
      if (rest.length === 0 || [...rest].every((ch) => ch === openFenceChar)) {
        openFenceChar = null
        openFenceLen = 0
      }
    }

    const canSplitHere =
      !openFenceChar && currentChars >= maxChunkChars && line.trim() === ''
    if (canSplitHere && current.length > 0) {
      chunks.push(current.join('\n'))
      current = []
      currentChars = 0
      continue
    }

    current.push(line)
    currentChars += line.length + 1
  }

  if (current.length > 0) {
    chunks.push(current.join('\n'))
  }
  return chunks.length > 0 ? chunks : [content]
}
