import { useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import { isMultiKeyChannel } from '../lib'
import { keyHealthSummaryVariant } from '../lib/key-health'
import type { Channel } from '../types'
import { useChannels } from './channels-provider'
import { KeyHealthSummaryContext } from './key-health-context'

type KeyHealthBadgeProps = {
  channel: Channel
}

/**
 * Shows how many keys of a channel can serve traffic now. Healthy single-key
 * channels show nothing; a resting or disabled one shows 0/1. On a multi-key
 * channel the badge opens key management.
 */
export function KeyHealthBadge(props: KeyHealthBadgeProps) {
  const { t } = useTranslation()
  const summaries = useContext(KeyHealthSummaryContext)
  const { setCurrentRow, setOpen } = useChannels()
  const summary = summaries[props.channel.id]
  const manageable = isMultiKeyChannel(props.channel)
  if (!summary || (summary.total <= 1 && summary.alive === summary.total)) {
    return null
  }
  return (
    <TooltipProvider delay={100}>
      <Tooltip>
        <TooltipTrigger
          render={
            manageable ? (
              <button
                type='button'
                className='focus-visible:ring-ring/50 shrink-0 cursor-pointer rounded-full focus-visible:ring-2 focus-visible:outline-none'
                onClick={(event) => {
                  event.stopPropagation()
                  setCurrentRow(props.channel)
                  setOpen('multi-key-manage')
                }}
              />
            ) : (
              <span className='shrink-0' />
            )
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
          {manageable
            ? t('Keys alive now. Click to manage keys')
            : t('Keys alive now (not resting or disabled)')}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
