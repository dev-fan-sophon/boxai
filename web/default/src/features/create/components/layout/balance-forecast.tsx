import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { AlertTriangle, Wallet } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { formatRunway, useQuotaForecast } from '@/hooks/use-quota-forecast'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Studio balance chip: current balance, and on open how long it lasts at the
 * user's recent spending pace. Turns into a warning when the forecast is low.
 */
export function BalanceForecast(props: {
  compact?: boolean
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
}) {
  const { t } = useTranslation()
  const forecast = useQuotaForecast().data
  if (!forecast) return null

  const balance = formatQuota(Math.max(forecast.quota, 0))
  const runway = formatRunway(forecast.days_left, t)
  const Icon = forecast.low ? AlertTriangle : Wallet

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type='button'
            title={`${t('Balance')}: ${balance}`}
            className={cn(
              'focus-visible:ring-ring transition-ui duration-control inline-flex shrink-0 items-center justify-center text-xs font-medium tabular-nums outline-none focus-visible:ring-2',
              props.compact
                ? 'relative size-10 rounded-xl'
                : 'h-7 gap-1.5 rounded-full px-2.5 ring-1',
              props.compact &&
                (forecast.low
                  ? 'bg-warning/15 text-warning hover:bg-warning/25'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'),
              !props.compact &&
                (forecast.low
                  ? 'bg-warning/10 text-warning ring-warning/30'
                  : 'bg-muted/70 text-muted-foreground ring-border/60 hover:text-foreground')
            )}
            aria-label={`${t('Balance forecast')}: ${balance}`}
          />
        }
      >
        <Icon className='size-4' aria-hidden='true' />
        {!props.compact && <span>{balance}</span>}
        {props.compact && forecast.low && (
          <span
            aria-hidden='true'
            className='bg-warning absolute top-2 right-2 size-1.5 rounded-full'
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align={props.align ?? 'end'}
        side={props.side ?? 'bottom'}
        sideOffset={8}
        className='w-72 gap-3 p-3'
      >
        <PopoverHeader>
          <PopoverTitle>{t('Balance forecast')}</PopoverTitle>
          <PopoverDescription>
            {t('Estimated from your spending over the last 7 days.')}
          </PopoverDescription>
        </PopoverHeader>
        <dl className='grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-xs'>
          <dt className='text-muted-foreground'>{t('Balance')}</dt>
          <dd className='font-medium tabular-nums'>{balance}</dd>
          <dt className='text-muted-foreground'>{t('Spent in last 24h')}</dt>
          <dd className='font-medium tabular-nums'>
            {formatQuota(forecast.spent_24h)}
          </dd>
          <dt className='text-muted-foreground'>{t('Typical daily spend')}</dt>
          <dd className='font-medium tabular-nums'>
            {formatQuota(forecast.daily_spend)}
          </dd>
          <dt className='text-muted-foreground'>{t('Estimated to last')}</dt>
          <dd
            className={cn(
              'font-medium tabular-nums',
              forecast.low && 'text-warning'
            )}
          >
            {runway ?? t('No recent usage')}
          </dd>
        </dl>
        {forecast.low && (
          <p className='text-warning text-xs'>
            {t('Your balance is running low')}
          </p>
        )}
        <Button
          size='sm'
          variant={forecast.low ? 'default' : 'outline'}
          render={<Link to='/billing' />}
        >
          {t('Top up')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
