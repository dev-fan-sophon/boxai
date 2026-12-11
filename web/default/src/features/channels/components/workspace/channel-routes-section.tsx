import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'

import type { ChannelRouteMembership } from '../../lib/channel-routes'

/**
 * Every model route that lists the channel: its tier, weight and share of
 * the tier. Disabling or deleting the channel affects exactly these models.
 */
export function ChannelRoutesSection(props: {
  memberships: ChannelRouteMembership[]
  enabled: boolean
}) {
  const { t } = useTranslation()
  if (props.memberships.length === 0) {
    return (
      <p className='text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm'>
        {props.enabled
          ? t(
              'No model route lists this channel, so it serves no requests. Add it to a route in model routing.'
            )
          : t('No model route lists this channel')}
      </p>
    )
  }
  return (
    <div className='overflow-hidden rounded-lg border'>
      <table className='w-full text-sm'>
        <thead className='bg-muted/40 text-muted-foreground text-xs'>
          <tr>
            <th className='px-3 py-2 text-start font-medium'>{t('Model')}</th>
            <th className='px-3 py-2 text-start font-medium'>{t('Tier')}</th>
            <th className='px-3 py-2 text-end font-medium'>{t('Weight')}</th>
            <th className='px-3 py-2 text-end font-medium'>
              {t('Share in tier')}
            </th>
          </tr>
        </thead>
        <tbody className='divide-y'>
          {props.memberships.map((membership) => (
            <tr key={membership.model}>
              <td className='px-3 py-1.5'>
                <Link
                  to='/channels/model-routing'
                  search={{ model: membership.model }}
                  className='hover:text-primary font-mono text-xs hover:underline'
                >
                  {membership.model}
                </Link>
                {!membership.enabled && (
                  <StatusBadge
                    label={t('Disabled')}
                    variant='neutral'
                    size='sm'
                    copyable={false}
                    className='ms-2'
                  />
                )}
              </td>
              <td className='px-3 py-1.5 text-xs tabular-nums'>
                <StatusBadge
                  label={`T${membership.tier} / ${membership.tierCount}`}
                  variant={membership.tier === 1 ? 'info' : 'neutral'}
                  size='sm'
                  copyable={false}
                />
                {membership.peers > 0 && (
                  <span className='text-muted-foreground ms-2'>
                    {t('+{{count}} in tier', { count: membership.peers })}
                  </span>
                )}
              </td>
              <td className='px-3 py-1.5 text-end text-xs tabular-nums'>
                {membership.weight}
              </td>
              <td className='px-3 py-1.5 text-end text-xs tabular-nums'>
                {Math.round(membership.tierShare * 100)}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
