import type { TFunction } from 'i18next'

import { LOG_TYPE_ENUM } from '../constants'
import type { UsageLog } from '../data/schema'
import type { LogOtherData, RequestAttempt } from '../types'

/** Outcome of a request log: consume rows succeeded, error rows failed. */
export type RequestOutcome = {
  failed: boolean
  statusCode?: number
  errorCode?: string
}

export function getRequestOutcome(
  log: Pick<UsageLog, 'type'>,
  other: LogOtherData | null
): RequestOutcome | null {
  if (log.type === LOG_TYPE_ENUM.CONSUME) return { failed: false }
  if (log.type !== LOG_TYPE_ENUM.ERROR) return null
  const statusCode =
    typeof other?.status_code === 'number' && other.status_code > 0
      ? other.status_code
      : undefined
  return {
    failed: true,
    statusCode,
    errorCode: other?.error_code || undefined,
  }
}

/** One line per upstream attempt, e.g. "#1 channel 3 (name) key 0 · 502 timeout · 1200ms · failed". */
export function formatAttemptLine(
  attempt: RequestAttempt,
  channelNames: Record<number, string>,
  t: TFunction
): string {
  const name = channelNames[attempt.channel_id]
  const parts = [
    `#${attempt.attempt} ${t('Channel')} ${attempt.channel_id}${name ? ` (${name})` : ''} ${t('Key')} ${attempt.key_index}`,
  ]
  if (attempt.tier) parts.push(`${t('Tier')} ${attempt.tier}`)
  const outcome = [
    attempt.status_code > 0 ? String(attempt.status_code) : '',
    attempt.error_code,
  ]
    .filter(Boolean)
    .join(' ')
  if (outcome) parts.push(outcome)
  parts.push(`${attempt.latency_ms}ms`)
  parts.push(attempt.success ? t('Success') : t('Failed'))
  return parts.join(' · ')
}

/** Plain-text summary an admin pastes into a ticket or chat. */
export function buildTroubleshootingSummary(args: {
  log: UsageLog
  other: LogOtherData | null
  attempts: RequestAttempt[]
  time: string
  t: TFunction
}): string {
  const { log, other, attempts, t } = args
  const outcome = getRequestOutcome(log, other)
  let status = '-'
  if (outcome) {
    status = outcome.failed
      ? [t('Failed'), outcome.statusCode, outcome.errorCode]
          .filter(Boolean)
          .join(' ')
      : t('Success')
  }
  const lines = [
    `${t('Time')}: ${args.time}`,
    `${t('User')}: ${log.username || '-'} (ID ${log.user_id})`,
    `${t('Token')}: ${log.token_name || '-'} (ID ${log.token_id})`,
    `${t('Model')}: ${log.model_name || '-'}`,
    `${t('Status')}: ${status}`,
  ]
  if (outcome?.failed && log.content) {
    lines.push(`${t('Error')}: ${log.content}`)
  }
  lines.push(`${t('Request ID')}: ${log.request_id || '-'}`)
  if (log.upstream_request_id) {
    lines.push(`${t('Upstream Request ID')}: ${log.upstream_request_id}`)
  }
  if (attempts.length > 0) {
    const channelNames: Record<number, string> = log.channel_name
      ? { [log.channel]: log.channel_name }
      : {}
    lines.push(`${t('Route chain')}:`)
    for (const attempt of attempts) {
      lines.push(`  ${formatAttemptLine(attempt, channelNames, t)}`)
    }
  }
  return lines.join('\n')
}
