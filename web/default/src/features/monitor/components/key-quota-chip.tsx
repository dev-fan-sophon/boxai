import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import {
  formatQuotaPercent,
  formatQuotaReset,
  KEY_QUOTA_METER_KEYS,
  keyQuotaVariant,
} from '../lib/key-quota'
import type { KeyQuotaSummary } from '../types'

/**
 * The lowest remaining upstream quota meter of a channel's keys, shown next
 * to its key count. Amber from 80% used, red once a meter is used up.
 */
export function KeyQuotaChip(props: { summary?: KeyQuotaSummary }) {
  const { t } = useTranslation()
  const summary = props.summary
  if (!summary) return null
  const meter = t(KEY_QUOTA_METER_KEYS[summary.meter] ?? summary.meter)
  const percent = formatQuotaPercent(summary.remaining_percent)
  let detail = t('Lowest quota left: {{meter}} {{percent}} on key #{{key}}', {
    meter,
    percent,
    key: summary.key_index + 1,
  })
  if (summary.resets_at) {
    detail = `${detail} · ${t('Resets {{time}}', {
      time: formatQuotaReset(summary.resets_at),
    })}`
  }
  return (
    <TooltipProvider delay={100}>
      <Tooltip>
        <TooltipTrigger
          render={<span className='inline-flex shrink-0' tabIndex={0} />}
        >
          <StatusBadge
            label={percent}
            variant={keyQuotaVariant(summary)}
            size='sm'
            copyable={false}
            className='tabular-nums'
            aria-label={detail}
          />
        </TooltipTrigger>
        <TooltipContent side='top'>{detail}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
