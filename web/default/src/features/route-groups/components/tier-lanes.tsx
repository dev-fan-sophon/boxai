import { useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { ArrowLeft, ArrowRight, Plus, Trash2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { cn } from '@/lib/utils'

import {
  addMember,
  moveMember,
  removeMember,
  removeTier,
  type MemberPosition,
} from '../lib/tiers'
import type { RouteCandidate, RouteTier } from '../types'
import { TierMemberCard } from './tier-member-card'

type TierLanesProps = {
  tiers: RouteTier[]
  candidates: RouteCandidate[]
  onChange: (tiers: RouteTier[]) => void
}

const DRAG_TYPE = 'application/x-route-member'

/**
 * Tiers as wrapping columns. Members drag between and within tiers; the arrow buttons
 * on each card move it to the neighbouring tier for keyboard users.
 */
export function TierLanes(props: TierLanesProps) {
  const { t } = useTranslation()
  const [dropTarget, setDropTarget] = useState<MemberPosition | null>(null)
  const used = new Set(
    props.tiers.flatMap((tier) => tier.members.map((m) => m.channel_id))
  )
  const available = props.candidates.filter((c) => !used.has(c.id))
  const byId = new Map(props.candidates.map((c) => [c.id, c]))

  const handleDrop = (event: DragEvent, to: MemberPosition) => {
    event.preventDefault()
    event.stopPropagation()
    setDropTarget(null)
    const id = Number(event.dataTransfer.getData(DRAG_TYPE))
    if (id > 0) props.onChange(moveMember(props.tiers, id, to))
  }

  const allowDrop = (event: DragEvent, to: MemberPosition) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (dropTarget?.tier !== to.tier || dropTarget.index !== to.index) {
      setDropTarget(to)
    }
  }

  return (
    <div className='flex min-w-0 flex-wrap gap-3 pb-2'>
      {props.tiers.map((tier, tierIndex) => (
        <section
          // Tiers are positional: tier N is the Nth failover level, so its
          // index is its identity.
          // eslint-disable-next-line react/no-array-index-key
          key={tierIndex}
          aria-label={t('Tier {{n}}', { n: tierIndex + 1 })}
          onDragOver={(e) =>
            allowDrop(e, { tier: tierIndex, index: tier.members.length })
          }
          onDragLeave={() => setDropTarget(null)}
          onDrop={(e) =>
            handleDrop(e, { tier: tierIndex, index: tier.members.length })
          }
          className={cn(
            'bg-muted/40 flex w-64 shrink-0 flex-col gap-2 rounded-lg border p-2',
            dropTarget?.tier === tierIndex && 'border-primary'
          )}
        >
          <header className='flex items-center justify-between gap-2'>
            <h4 className='text-sm font-medium'>
              {t('Tier {{n}}', { n: tierIndex + 1 })}
            </h4>
            <Button
              variant='ghost'
              size='sm'
              aria-label={t('Remove tier')}
              title={t('Remove tier')}
              disabled={props.tiers.length <= 1}
              onClick={() => props.onChange(removeTier(props.tiers, tierIndex))}
            >
              <Trash2 className='h-4 w-4' />
            </Button>
          </header>
          {tier.members.length === 0 && (
            <p className='text-muted-foreground py-4 text-center text-xs'>
              {t('Drop channels here')}
            </p>
          )}
          {tier.members.map((member, index) => (
            <div
              key={member.channel_id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, String(member.channel_id))
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => allowDrop(e, { tier: tierIndex, index })}
              onDrop={(e) => handleDrop(e, { tier: tierIndex, index })}
              className={cn(
                'cursor-grab rounded-md border-t-2 border-transparent active:cursor-grabbing',
                dropTarget?.tier === tierIndex &&
                  dropTarget.index === index &&
                  'border-primary'
              )}
            >
              <TierMemberCard
                member={member}
                candidate={byId.get(member.channel_id)}
                tiers={props.tiers}
                onChange={props.onChange}
                moveButtons={
                  <>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Move to previous tier')}
                      disabled={tierIndex === 0}
                      onClick={() =>
                        props.onChange(
                          moveMember(props.tiers, member.channel_id, {
                            tier: tierIndex - 1,
                            index: Number.MAX_SAFE_INTEGER,
                          })
                        )
                      }
                    >
                      <ArrowLeft className='h-3.5 w-3.5' />
                    </Button>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Move to next tier')}
                      disabled={tierIndex === props.tiers.length - 1}
                      onClick={() =>
                        props.onChange(
                          moveMember(props.tiers, member.channel_id, {
                            tier: tierIndex + 1,
                            index: Number.MAX_SAFE_INTEGER,
                          })
                        )
                      }
                    >
                      <ArrowRight className='h-3.5 w-3.5' />
                    </Button>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Remove channel')}
                      onClick={() =>
                        props.onChange(
                          removeMember(props.tiers, member.channel_id)
                        )
                      }
                    >
                      <Trash2 className='h-3.5 w-3.5' />
                    </Button>
                  </>
                }
              />
            </div>
          ))}
          <NativeSelect
            aria-label={t('Add channel to tier {{n}}', { n: tierIndex + 1 })}
            value=''
            disabled={available.length === 0}
            onChange={(e) => {
              const id = Number(e.target.value)
              if (id > 0) props.onChange(addMember(props.tiers, tierIndex, id))
            }}
          >
            <NativeSelectOption value=''>
              {available.length === 0
                ? t('No more channels serve these models')
                : t('Add channel…')}
            </NativeSelectOption>
            {available.map((candidate) => (
              <NativeSelectOption key={candidate.id} value={candidate.id}>
                #{candidate.id} {candidate.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </section>
      ))}
      <Button
        variant='outline'
        className='h-auto min-h-24 w-28 shrink-0 flex-col gap-1 border-dashed'
        onClick={() => props.onChange([...props.tiers, { members: [] }])}
      >
        <Plus className='h-4 w-4' />
        {t('Add tier')}
      </Button>
    </div>
  )
}
