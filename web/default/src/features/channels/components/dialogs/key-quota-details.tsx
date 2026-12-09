import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  formatQuotaPercent,
  formatQuotaReset,
  formatQuotaUSD,
  KEY_QUOTA_BALANCE_KEYS,
  KEY_QUOTA_METER_KEYS,
  KEY_QUOTA_STATE_KEYS,
  keyQuotaVariant,
} from '@/features/monitor/lib/key-quota'
import { cn } from '@/lib/utils'

import { formatRelativeTime } from '../../lib'
import type { KeyQuota, KeyQuotaMeter } from '../../types'

const METER_BAR_TONE = {
  danger: 'bg-destructive',
  warning: 'bg-warning',
  neutral: 'bg-primary',
} as const

function QuotaMeterBar(props: { meter: KeyQuotaMeter; nowMs: number }) {
  const { t } = useTranslation()
  const variant = keyQuotaVariant(props.meter)
  const tone =
    variant === 'danger' || variant === 'warning'
      ? METER_BAR_TONE[variant]
      : METER_BAR_TONE.neutral
  const label = t(KEY_QUOTA_METER_KEYS[props.meter.name] ?? props.meter.name)
  const remaining = formatQuotaPercent(props.meter.remaining_percent)
  const reset =
    props.meter.resets_at && props.meter.resets_at * 1000 > props.nowMs
      ? formatQuotaReset(props.meter.resets_at, props.nowMs)
      : ''
  let title = t('{{meter}}: {{percent}} left', {
    meter: label,
    percent: remaining,
  })
  if (reset) title = `${title} · ${t('Resets {{time}}', { time: reset })}`
  return (
    <div
      className='grid grid-cols-[4rem_4rem_minmax(0,1fr)] items-center gap-2'
      title={title}
    >
      <span className='text-muted-foreground truncate'>{label}</span>
      <div
        className='bg-muted h-1.5 w-full overflow-hidden rounded-full'
        role='meter'
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={props.meter.remaining_percent}
      >
        <div
          className={cn('h-full rounded-full', tone)}
          style={{ width: `${props.meter.remaining_percent}%` }}
        />
      </div>
      <span
        className={cn(
          'truncate tabular-nums',
          variant === 'danger' && 'text-destructive',
          variant === 'warning' && 'text-warning-subtle-foreground'
        )}
      >
        {remaining}
        {reset && <span className='text-muted-foreground'> · {reset}</span>}
      </span>
    </div>
  )
}

/**
 * The upstream account, quota meters and balances of one key, as the
 * background poller last read them.
 */
export function KeyQuotaDetails(props: {
  quota?: KeyQuota
  nowMs: number
  locale?: string
}) {
  const { t } = useTranslation()
  const quota = props.quota
  if (!quota || (!quota.fetched_at && !quota.checked_at && !quota.error)) {
    return (
      <p className='text-muted-foreground text-xs'>{t('Quota not read yet')}</p>
    )
  }
  const stateKey = quota.state ? KEY_QUOTA_STATE_KEYS[quota.state] : undefined
  const heading = [quota.account, quota.plan].filter(Boolean).join(' · ')
  return (
    <div className='space-y-1 text-xs'>
      {(heading || stateKey) && (
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          {heading && (
            <span className='truncate font-medium' title={heading}>
              {heading}
            </span>
          )}
          {stateKey && (
            <StatusBadge
              label={t(stateKey)}
              variant={quota.state === 'no_subscription' ? 'neutral' : 'danger'}
              size='sm'
              copyable={false}
            />
          )}
        </div>
      )}
      {quota.error && (
        <p className='text-destructive truncate' title={quota.error}>
          {quota.error}
        </p>
      )}
      {quota.meters.map((meter) => (
        <QuotaMeterBar key={meter.name} meter={meter} nowMs={props.nowMs} />
      ))}
      {quota.balances.length > 0 && (
        <div className='text-muted-foreground flex flex-wrap gap-x-3 tabular-nums'>
          {quota.balances.map((balance) => (
            <span key={balance.name}>
              {t(KEY_QUOTA_BALANCE_KEYS[balance.name] ?? balance.name)}{' '}
              <span className='text-foreground'>
                {formatQuotaUSD(balance.amount_usd, props.locale)}
              </span>
            </span>
          ))}
        </div>
      )}
      {quota.fetched_at ? (
        <p className='text-muted-foreground'>
          {t('Quota updated {{time}}', {
            time: formatRelativeTime(quota.fetched_at, props.locale),
          })}
        </p>
      ) : null}
    </div>
  )
}
