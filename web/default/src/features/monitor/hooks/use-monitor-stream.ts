import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { readServerSentEvents } from '@/lib/sse'

import { parseMonitorChanges } from '../lib/monitor'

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
        await readServerSentEvents('/api/monitor/stream', {
          signal: controller.signal,
          onOpen: () => setConnected(true),
          onEvent: (message) => {
            if (
              message.event === 'changes' &&
              parseMonitorChanges(message.data).length > 0
            ) {
              void queryClient.invalidateQueries({ queryKey: ['monitor'] })
            }
          },
        })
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
