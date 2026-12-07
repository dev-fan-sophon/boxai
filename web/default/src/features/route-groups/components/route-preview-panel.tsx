import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Loader2 } from '@/components/icons'
import { StatusBadge } from '@/components/status-badge'
import { formatRestCountdown } from '@/features/channels/lib/key-health'

import { previewRouteGroup, routeGroupQueryKeys } from '../api'
import type { RouteGroupDraft, RouteMemberPreview } from '../types'

type RoutePreviewPanelProps = {
  draft: RouteGroupDraft
}

function memberState(member: RouteMemberPreview, nowMs: number) {
  if (!member.exists) return { labelKey: 'Missing', variant: 'danger' } as const
  if (!member.enabled) {
    return { labelKey: 'Disabled', variant: 'danger' } as const
  }
  if (member.rest_until && formatRestCountdown(member.rest_until, nowMs)) {
    return { labelKey: 'Resting', variant: 'warning' } as const
  }
  return { labelKey: 'Healthy', variant: 'success' } as const
}

/**
 * Resolved failover order of the draft with each member's live health,
 * refreshed while the editor stays open.
 */
export function RoutePreviewPanel(props: RoutePreviewPanelProps) {
  const { t } = useTranslation()
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const preview = useQuery({
    queryKey: routeGroupQueryKeys.preview(props.draft),
    queryFn: () => previewRouteGroup(props.draft),
    refetchInterval: 15_000,
    placeholderData: (previous) => previous,
  })

  if (!preview.data) {
    return (
      <div className='flex justify-center py-6'>
        <Loader2 className='text-muted-foreground h-5 w-5 animate-spin' />
      </div>
    )
  }
  const problems = preview.data.problems ?? []
  return (
    <div className='space-y-3 text-sm'>
      {problems.length > 0 && (
        <ul className='text-destructive list-disc space-y-1 pl-5 text-xs'>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <ol className='space-y-3'>
        {preview.data.tiers.map((tier) => {
          const totalWeight = tier.members.reduce(
            (sum, member) => sum + Math.max(member.weight, 0),
            0
          )
          return (
            <li key={tier.tier} className='space-y-1'>
              <div className='text-muted-foreground text-xs font-medium'>
                {t('Tier {{n}}', { n: tier.tier })}
              </div>
              {tier.members.map((member) => {
                const state = memberState(member, nowMs)
                const share =
                  totalWeight > 0
                    ? Math.round((member.weight / totalWeight) * 100)
                    : Math.round(100 / tier.members.length)
                return (
                  <div
                    key={member.channel_id}
                    className='flex items-center gap-2 text-xs'
                  >
                    <StatusBadge
                      label={t(state.labelKey)}
                      variant={state.variant}
                      size='sm'
                      showDot
                      copyable={false}
                    />
                    <span className='min-w-0 flex-1 truncate'>
                      #{member.channel_id} {member.channel_name}
                    </span>
                    {member.rest_until ? (
                      <span className='text-muted-foreground font-mono tabular-nums'>
                        {formatRestCountdown(member.rest_until, nowMs)}
                      </span>
                    ) : null}
                    <span className='text-muted-foreground tabular-nums'>
                      {t('{{alive}}/{{total}} keys', member.keys)}
                    </span>
                    <span className='w-10 text-right tabular-nums'>
                      {share}%
                    </span>
                  </div>
                )
              })}
            </li>
          )
        })}
      </ol>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Traffic goes to healthy members of the first tier by weight; resting members are skipped until every tier is resting.'
        )}
      </p>
    </div>
  )
}
