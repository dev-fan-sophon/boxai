import { useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { KeyQuotaChip } from '@/features/monitor/components/key-quota-chip'

import { keyHealthSummaryVariant } from '../lib/key-health'
import type { Channel } from '../types'
import { useChannels } from './channels-provider'
import { KeyHealthSummaryContext } from './key-health-context'

type KeyHealthBadgeProps = {
  channel: Channel
}

/**
 * Shows how many keys of a channel can serve traffic now. Healthy single-key
 * channels show nothing; a resting or disabled one shows 0/1. The badge opens
 * key management. Channels whose upstream reports key quota also show their
 * lowest remaining quota meter.
 */
export function KeyHealthBadge(props: KeyHealthBadgeProps) {
  const { t } = useTranslation()
  const summaries = useContext(KeyHealthSummaryContext)
  const { setCurrentRow, setOpen } = useChannels()
  const summary = summaries[props.channel.id]
  if (!summary) return null
  const quotaChip = <KeyQuotaChip summary={summary.quota} />
  if (summary.total <= 1 && summary.alive === summary.total) {
    return quotaChip
  }
  return (
    <>
      <TooltipProvider delay={100}>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type='button'
                className='focus-visible:ring-ring/50 shrink-0 cursor-pointer rounded-full focus-visible:ring-2 focus-visible:outline-none'
                onClick={(event) => {
                  event.stopPropagation()
                  setCurrentRow(props.channel)
                  setOpen('multi-key-manage')
                }}
              />
            }
          >
            <StatusBadge
              label={`${summary.alive}/${summary.total}`}
              variant={keyHealthSummaryVariant(summary)}
              size='sm'
              showDot
              copyable={false}
            />
          </TooltipTrigger>
          <TooltipContent side='top'>
            {t('Keys alive now. Click to manage keys')}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {quotaChip}
    </>
  )
}
