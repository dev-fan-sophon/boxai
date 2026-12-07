import { describe, expect, it } from 'vitest'

import type { RelayAttempt } from '../types'
import {
  attemptsToPolicyEvents,
  budgetProgress,
  formatCountdown,
  formatMs,
  formatPercent,
  parseMonitorStreamBlock,
  recentMonths,
  restingSecondsLeft,
  sparklineData,
  statusTone,
} from './monitor'

describe('monitor helpers', () => {
  it('maps statuses to the shared tones', () => {
    expect(statusTone('healthy')).toBe('success')
    expect(statusTone('degraded')).toBe('warning')
    expect(statusTone('resting')).toBe('warning')
    expect(statusTone('down')).toBe('danger')
    expect(statusTone('disabled')).toBe('danger')
    expect(statusTone('no_traffic')).toBe('neutral')
  })

  it('formats percentages and durations', () => {
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(99.5)).toBe('99.5%')
    expect(formatPercent(99.98765)).toBe('99.99%')
    expect(formatMs(0)).toBe('—')
    expect(formatMs(850)).toBe('850 ms')
    expect(formatMs(2345)).toBe('2.35 s')
    expect(formatMs(12340)).toBe('12.3 s')
  })

  it('clamps the error budget progress', () => {
    expect(budgetProgress(1)).toBe(100)
    expect(budgetProgress(0.6)).toBe(60)
    expect(budgetProgress(-1)).toBe(0)
    expect(budgetProgress(Number.NaN)).toBe(0)
  })

  it('counts down resting keys', () => {
    expect(restingSecondsLeft(0, 1_000_000)).toBe(0)
    expect(restingSecondsLeft(1090, 1_000_000)).toBe(90)
    expect(restingSecondsLeft(900, 1_000_000)).toBe(0)
    expect(formatCountdown(90)).toBe('1:30')
    expect(formatCountdown(5)).toBe('0:05')
  })

  it('parses stream change blocks and ignores pings', () => {
    expect(parseMonitorStreamBlock(': ping 1')).toBeNull()
    const parsed = parseMonitorStreamBlock(
      'event: changes\ndata: [{"type":"status","model_name":"m","from":"healthy","to":"down"}]'
    )
    expect(parsed?.event).toBe('changes')
    expect(parsed?.changes).toEqual([
      { type: 'status', model_name: 'm', from: 'healthy', to: 'down' },
    ])
    expect(
      parseMonitorStreamBlock('event: snapshot\ndata: {"ts":1}')?.changes
    ).toEqual([])
  })

  it('lists months across a year boundary', () => {
    expect(recentMonths(new Date(Date.UTC(2026, 1, 15)), 3)).toEqual([
      '2026-02',
      '2026-01',
      '2025-12',
    ])
  })

  it('turns no-traffic sparkline points into gaps', () => {
    expect(sparklineData([100, -1, 50])).toEqual([
      { index: 0, value: 100 },
      { index: 1, value: null },
      { index: 2, value: 50 },
    ])
  })

  it('rebuilds a failover chain as policy events', () => {
    const base: RelayAttempt = {
      id: 1,
      created_at: 0,
      request_id: 'r',
      model_name: 'm',
      upstream_model: '',
      user_group: 'default',
      channel_id: 1,
      key_index: 0,
      attempt: 1,
      is_final: false,
      success: false,
      status_code: 502,
      error_class: '5xx',
      error_code: '',
      latency_ms: 400,
      elapsed_ms: 400,
      ttft_ms: 0,
      is_stream: false,
    }
    const events = attemptsToPolicyEvents([
      base,
      {
        ...base,
        id: 2,
        channel_id: 2,
        attempt: 2,
        is_final: true,
        success: true,
        status_code: 0,
        error_class: '',
        latency_ms: 600,
        elapsed_ms: 1010,
      },
    ])
    expect(
      events.map((e) => [
        e.attempt,
        e.channel_id,
        e.decision.action,
        e.elapsed_ms,
      ])
    ).toEqual([
      [1, 1, 'attempt', 0],
      [1, 1, 'failure', 400],
      [2, 2, 'attempt', 410],
      [2, 2, 'success', 1010],
    ])
    expect(events[1].status).toBe(502)
  })
})
