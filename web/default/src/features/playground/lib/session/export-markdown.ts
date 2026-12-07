import type { Message } from '../../types'

export function resolveMessageMarkdownText(message: Message): string {
  const versions = message.versions ?? []
  const activeIdx =
    typeof message.activeVersion === 'number' &&
    message.activeVersion >= 0 &&
    message.activeVersion < versions.length
      ? message.activeVersion
      : versions.length - 1
  const versionText = versions[activeIdx]?.content ?? ''
  if (versionText.trim()) return versionText

  if (Array.isArray(message.parts) && message.parts.length > 0) {
    return message.parts
      .map((part) => (part.type === 'text' ? part.text : ''))
      .filter(Boolean)
      .join('\n\n')
  }
  return ''
}

export function formatConversationMarkdown(input: {
  title?: string
  model?: string
  messages: Message[]
  exportedAt?: number
}): string {
  const title = input.title?.trim() || 'New chat'
  const lines: string[] = [`# ${title}`, '']
  if (input.model?.trim()) {
    lines.push(`- **Model:** ${input.model.trim()}`)
  }
  const iso = new Date(input.exportedAt ?? Date.now()).toISOString()
  lines.push(`- **Exported:** ${iso}`)

  for (const message of input.messages) {
    if (message.from !== 'user' && message.from !== 'assistant') continue
    if (message.modelChangeFrom || message.modelChangeTo) continue

    const body = resolveMessageMarkdownText(message).trim()
    const attachmentNames =
      message.attachments?.map((att) => att.name).filter(Boolean) ?? []
    if (!body && attachmentNames.length === 0) continue

    const heading =
      message.from === 'user'
        ? '## User'
        : `## Assistant${message.model?.trim() ? ` (${message.model.trim()})` : ''}`
    lines.push('', heading)

    if (attachmentNames.length > 0) {
      lines.push('', `> Attachments: ${attachmentNames.join(', ')}`)
    }
    if (body) {
      lines.push('', body)
    }
  }

  return `${lines.join('\n').trimEnd()}\n`
}

export function sanitizeMarkdownFilename(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9\u00c0-\u024f\u1e00-\u1eff_-]+/gi, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'boxai-chat'}.md`
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
