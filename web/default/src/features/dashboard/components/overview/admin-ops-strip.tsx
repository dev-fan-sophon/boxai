import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Receipt, Server, ShieldCheck, Users } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { getTopUpReviews } from '@/features/billing/api'
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import { cn } from '@/lib/utils'

export function AdminOpsStrip() {
  const { t } = useTranslation()

  const reviewsQuery = useQuery({
    queryKey: ['admin-ops', 'pending-topup-reviews'],
    queryFn: () =>
      getTopUpReviews({
        status: 'submitted',
        keyword: '',
        page: 1,
        page_size: 1,
      }),
    staleTime: 60_000,
  })

  const pendingReviews = reviewsQuery.data?.data?.total ?? 0

  const items = [
    {
      key: 'topup-reviews',
      label: t('Top-up reviews'),
      to: '/topup-reviews' as const,
      icon: Receipt,
      badge: pendingReviews > 0 ? pendingReviews : undefined,
      highlight: pendingReviews > 0,
    },
    {
      key: 'channels',
      label: t('Channels'),
      to: '/channels' as const,
      icon: Server,
    },
    {
      key: 'users',
      label: t('Users'),
      to: '/users' as const,
      icon: Users,
    },
  ]

  return (
    <Card className='border-border/70 bg-card/80 px-3 py-2.5 shadow-xs'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-muted-foreground text-xs font-medium tracking-wide uppercase'>
          {t('Admin operations')}
        </span>
        <div className='flex flex-wrap items-center gap-1.5'>
          {items.map((item) => {
            const Icon = item.icon
            return (
              <Link
                key={item.key}
                to={item.to}
                className={cn(
                  'border-border/70 bg-background hover:border-border hover:bg-accent/60 transition-ui inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium',
                  item.highlight && 'border-warning/50 bg-warning/5'
                )}
              >
                <Icon
                  className='text-muted-foreground size-3.5'
                  aria-hidden='true'
                />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <Badge
                    variant='secondary'
                    className='text-2xs h-4 px-1.5 tabular-nums'
                  >
                    {item.badge}
                  </Badge>
                )}
              </Link>
            )
          })}
          <Link
            to='/admin/usage-logs/$section'
            params={{ section: 'common' }}
            search={{ type: [String(LOG_TYPE_ENUM.MANAGE)] }}
            className='border-border/70 bg-background hover:border-border hover:bg-accent/60 transition-ui inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium'
          >
            <ShieldCheck
              className='text-muted-foreground size-3.5'
              aria-hidden='true'
            />
            <span>{t('Audit Logs')}</span>
          </Link>
        </div>
      </div>
    </Card>
  )
}
