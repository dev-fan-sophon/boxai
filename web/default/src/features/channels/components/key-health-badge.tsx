import { useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import { keyHealthSummaryVariant } from '../lib/key-health'
import { KeyHealthSummaryContext } from './key-health-context'

type KeyHealthBadgeProps = {
  channelId: number
}

/**
 * Shows how many keys of a channel can serve traffic now. Healthy single-key
 * channels show nothing; a resting or disabled one shows 0/1.
 */
export function KeyHealthBadge(props: KeyHealthBadgeProps) {
  const { t } = useTranslation()
  const summaries = useContext(KeyHealthSummaryContext)
  const summary = summaries[props.channelId]
  if (!summary || (summary.total <= 1 && summary.alive === summary.total)) {
    return null
  }
  return (
    <TooltipProvider delay={100}>
      <Tooltip>
        <TooltipTrigger render={<span className='shrink-0' />}>
          <StatusBadge
            label={`${summary.alive}/${summary.total}`}
            variant={keyHealthSummaryVariant(summary)}
            size='sm'
            showDot
            copyable={false}
          />
        </TooltipTrigger>
        <TooltipContent side='top'>
          {t('Keys alive now (not resting or disabled)')}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
