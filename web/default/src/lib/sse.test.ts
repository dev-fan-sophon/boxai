import { describe, expect, it } from 'vitest'

import { parseServerSentEvent } from './sse'

describe('parseServerSentEvent', () => {
  it('reads the event name and data and ignores pings', () => {
    expect(parseServerSentEvent(': ping 1')).toBeNull()
    expect(parseServerSentEvent('event: changes\ndata: [1]')).toEqual({
      event: 'changes',
      data: '[1]',
    })
    expect(parseServerSentEvent('data: {"status":"pulling"}')).toEqual({
      event: 'message',
      data: '{"status":"pulling"}',
    })
  })
})
