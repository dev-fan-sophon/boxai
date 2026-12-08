import { getCommonHeaders } from '@/lib/api'

export type ServerSentEvent = { event: string; data: string }

/**
 * Parses one SSE message block into its event name and data. Comment-only
 * blocks (pings) return null.
 */
export function parseServerSentEvent(block: string): ServerSentEvent | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trim())
  }
  if (data.length === 0) return null
  return { event, data: data.join('\n') }
}

type ReadServerSentEventsOptions = {
  method?: 'GET' | 'POST'
  body?: string
  signal: AbortSignal
  /** Called once the server accepted the stream. */
  onOpen?: () => void
  /** Called for every event; throwing ends the stream with that error. */
  onEvent: (event: ServerSentEvent) => void
}

/**
 * Reads an authenticated SSE endpoint until the server closes it. Rejects
 * when the request fails, the signal aborts or onEvent throws.
 */
export async function readServerSentEvents(
  url: string,
  options: ReadServerSentEventsOptions
): Promise<void> {
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: { ...getCommonHeaders(), Accept: 'text/event-stream' },
    body: options.body,
    signal: options.signal,
  })
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }
  options.onOpen?.()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      const event = parseServerSentEvent(block)
      if (event) options.onEvent(event)
    }
  }
}
