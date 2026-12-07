import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { GripVertical } from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { Input } from '@/components/ui/input'

import { parseKeyIndexes, updateMember } from '../lib/tiers'
import type { RouteCandidate, RouteMember, RouteTier } from '../types'

type TierMemberCardProps = {
  member: RouteMember
  candidate?: RouteCandidate
  tiers: RouteTier[]
  onChange: (tiers: RouteTier[]) => void
  moveButtons: ReactNode
}

/** One channel in a tier: weight and, for multi-key channels, a key subset. */
export function TierMemberCard(props: TierMemberCardProps) {
  const { t } = useTranslation()
  const [keysText, setKeysText] = useState(
    (props.member.key_indexes ?? []).join(', ')
  )
  const channelId = props.member.channel_id
  return (
    <div className='bg-background space-y-2 rounded-md border p-2 text-xs'>
      <div className='flex items-center gap-1'>
        <GripVertical
          className='text-muted-foreground h-4 w-4 shrink-0'
          aria-hidden='true'
        />
        <span className='min-w-0 flex-1 truncate font-medium'>
          #{channelId} {props.candidate?.name ?? t('Unknown channel')}
        </span>
        {props.candidate && props.candidate.status !== 1 && (
          <StatusBadge
            label={t('Disabled')}
            variant='danger'
            size='sm'
            copyable={false}
          />
        )}
      </div>
      <div className='flex items-center gap-2'>
        <label className='text-muted-foreground' htmlFor={`w-${channelId}`}>
          {t('Weight')}
        </label>
        <Input
          id={`w-${channelId}`}
          type='number'
          min={0}
          max={10000}
          className='h-7 w-16 shrink-0'
          value={props.member.weight}
          onChange={(e) =>
            props.onChange(
              updateMember(props.tiers, channelId, {
                weight: Math.max(0, Math.floor(Number(e.target.value) || 0)),
              })
            )
          }
        />
        <div className='ml-auto flex items-center'>{props.moveButtons}</div>
      </div>
      {props.candidate?.is_multi_key && (
        <div className='flex items-center gap-2'>
          <label className='text-muted-foreground' htmlFor={`k-${channelId}`}>
            {t('Keys')}
          </label>
          <Input
            id={`k-${channelId}`}
            className='h-7'
            placeholder={t('All {{n}} keys', {
              n: props.candidate.multi_key_size,
            })}
            value={keysText}
            onChange={(e) => setKeysText(e.target.value)}
            onBlur={() => {
              const indexes = parseKeyIndexes(keysText)
              setKeysText(indexes.join(', '))
              props.onChange(
                updateMember(props.tiers, channelId, {
                  key_indexes: indexes.length > 0 ? indexes : undefined,
                })
              )
            }}
          />
        </div>
      )}
    </div>
  )
}
