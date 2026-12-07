import { useTranslation } from 'react-i18next'

import { Eraser, Loader2, Activity } from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'

import {
  formatRestCountdown,
  KEY_HEALTH_STATUS_CONFIG,
  KEY_REST_REASON_KEYS,
} from '../../lib/key-health'
import type { KeyHealth } from '../../types'

type KeyHealthCellProps = {
  health?: KeyHealth
  nowMs: number
}

/** Health badge of one key with its rest countdown, reason and last error. */
export function KeyHealthCell(props: KeyHealthCellProps) {
  const { t } = useTranslation()
  const health = props.health
  if (!health) return <span className='text-muted-foreground'>-</span>
  const config = KEY_HEALTH_STATUS_CONFIG[health.status]
  const countdown = health.rest_until
    ? formatRestCountdown(health.rest_until, props.nowMs)
    : ''
  const reasonKey = health.reason ? KEY_REST_REASON_KEYS[health.reason] : ''
  const modelRests = (health.model_rests ?? []).filter(
    (rest) => formatRestCountdown(rest.rest_until, props.nowMs) !== ''
  )
  return (
    <div className='space-y-1 text-xs'>
      <div className='flex flex-wrap items-center gap-1.5'>
        <StatusBadge
          label={t(config.labelKey)}
          variant={config.variant}
          size='sm'
          showDot
          copyable={false}
        />
        {countdown && (
          <span className='text-muted-foreground font-mono tabular-nums'>
            {countdown}
          </span>
        )}
      </div>
      {health.status === 'resting' && reasonKey && (
        <div className='text-muted-foreground'>{t(reasonKey)}</div>
      )}
      {modelRests.map((rest) => (
        <div key={rest.model} className='text-muted-foreground truncate'>
          {t('{{model}} resting {{time}}', {
            model: rest.model,
            time: formatRestCountdown(rest.rest_until, props.nowMs),
          })}
        </div>
      ))}
      <div className='text-muted-foreground'>
        {t('{{ok}} ok / {{fail}} failed (1h)', {
          ok: health.success_count,
          fail: health.failure_count,
        })}
      </div>
      {health.last_error && (
        <div
          className='text-muted-foreground max-w-xs truncate'
          title={health.last_error}
        >
          {health.last_error}
        </div>
      )}
    </div>
  )
}

type KeyHealthActionsProps = {
  health?: KeyHealth
  busy: boolean
  onClearRest: () => void
  onProbe: () => void
}

/** Clear-rest and probe-now buttons of one key. */
export function KeyHealthActions(props: KeyHealthActionsProps) {
  const { t } = useTranslation()
  const resting =
    props.health?.status === 'resting' ||
    (props.health?.model_rests?.length ?? 0) > 0
  return (
    <div className='flex items-center justify-end gap-1'>
      {resting && (
        <Button
          variant='ghost'
          size='sm'
          disabled={props.busy}
          onClick={props.onClearRest}
          title={t('Clear rest')}
          aria-label={t('Clear rest')}
        >
          <Eraser className='h-4 w-4' />
        </Button>
      )}
      <Button
        variant='ghost'
        size='sm'
        disabled={props.busy || props.health?.status === 'probing'}
        onClick={props.onProbe}
        title={t('Probe now')}
        aria-label={t('Probe now')}
      >
        {props.busy ? (
          <Loader2 className='h-4 w-4 animate-spin' />
        ) : (
          <Activity className='h-4 w-4' />
        )}
      </Button>
    </div>
  )
}
