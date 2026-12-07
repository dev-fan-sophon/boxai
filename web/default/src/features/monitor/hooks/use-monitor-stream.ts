import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { getCommonHeaders } from '@/lib/api'

import { parseMonitorStreamBlock } from '../lib/monitor'

/**
 * Subscribes to /api/monitor/stream and refreshes monitor queries whenever the
 * server reports a change. Returns whether the stream is connected so callers
 * can fall back to polling while it is not.
 */
export function useMonitorStream(): boolean {
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const connect = async () => {
      try {
        const response = await fetch('/api/monitor/stream', {
          credentials: 'include',
          headers: { ...getCommonHeaders(), Accept: 'text/event-stream' },
          signal: controller.signal,
        })
        if (!response.ok || !response.body) throw new Error('stream failed')
        setConnected(true)
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split('\n\n')
          buffer = blocks.pop() ?? ''
          for (const block of blocks) {
            const message = parseMonitorStreamBlock(block)
            if (message?.event === 'changes' && message.changes.length > 0) {
              void queryClient.invalidateQueries({ queryKey: ['monitor'] })
            }
          }
        }
      } catch {
        // Aborted or failed: polling covers the gap until reconnect.
      }
      setConnected(false)
      if (!controller.signal.aborted) {
        retryTimer = setTimeout(() => void connect(), 30_000)
      }
    }

    void connect()
    return () => {
      controller.abort()
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [queryClient])

  return connected
}

/** Poll every 15s without a live stream, every minute with one. */
export function monitorRefetchInterval(live: boolean): number {
  return live ? 60_000 : 15_000
}
