import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { usageLogSchema } from '../data/schema'
import type { RequestAttempt } from '../types'
import {
  buildTroubleshootingSummary,
  getRequestOutcome,
} from './troubleshooting'

const t = ((key: string) => key) as unknown as TFunction

const baseLog = usageLogSchema.parse({
  id: 1,
  user_id: 7,
  created_at: 1700000000,
  type: 5,
  content: 'upstream timeout',
  username: 'alice',
  token_name: 'prod',
  token_id: 42,
  model_name: 'gpt-4o',
  channel: 3,
  channel_name: 'openai-main',
  request_id: 'req-1',
})

function attempt(overrides: Partial<RequestAttempt>): RequestAttempt {
  return {
    id: 1,
    request_id: 'req-1',
    channel_id: 3,
    key_index: 0,
    attempt: 1,
    status_code: 0,
    error_code: '',
    error_class: '',
    latency_ms: 0,
    ttft_ms: 0,
    success: false,
    is_final: false,
    ...overrides,
  }
}

describe('getRequestOutcome', () => {
  it('treats consume rows as success and error rows as failures with codes', () => {
    expect(getRequestOutcome({ type: 2 }, null)).toEqual({ failed: false })
    expect(
      getRequestOutcome(
        { type: 5 },
        { status_code: 502, error_code: 'bad_gateway' }
      )
    ).toEqual({ failed: true, statusCode: 502, errorCode: 'bad_gateway' })
    expect(getRequestOutcome({ type: 1 }, null)).toBeNull()
  })
})

describe('buildTroubleshootingSummary', () => {
  it('lists identity, outcome, request id and one line per attempt', () => {
    const summary = buildTroubleshootingSummary({
      log: baseLog,
      other: { status_code: 504, error_code: 'timeout' },
      attempts: [
        attempt({
          attempt: 1,
          status_code: 504,
          error_code: 'timeout',
          latency_ms: 30000,
        }),
        attempt({
          attempt: 2,
          channel_id: 9,
          key_index: 2,
          tier: 'backup',
          success: true,
          latency_ms: 800,
        }),
      ],
      time: '2026-12-09 10:00:00',
      t,
    })

    expect(summary).toBe(
      [
        'Time: 2026-12-09 10:00:00',
        'User: alice (ID 7)',
        'Token: prod (ID 42)',
        'Model: gpt-4o',
        'Status: Failed 504 timeout',
        'Error: upstream timeout',
        'Request ID: req-1',
        'Route chain:',
        '  #1 Channel 3 (openai-main) Key 0 · 504 timeout · 30000ms · Failed',
        '  #2 Channel 9 Key 2 · Tier backup · 800ms · Success',
      ].join('\n')
    )
  })
})
