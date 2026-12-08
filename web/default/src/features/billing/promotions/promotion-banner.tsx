import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { X } from '@/components/icons'
import { isAdminWorkspacePath } from '@/components/layout/lib/url-utils'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'

import { getPromotion } from './api'
import { eligiblePromotionTiers } from './tiers'

const DISMISSED_PROMO_PREFIX = 'boxai:promo-dismissed:'

export function PromotionBanner(props: {
  position: 'console_top' | 'billing'
}) {
  const { t, i18n } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ['topup-promotion'],
    queryFn: () => getPromotion(),
    refetchInterval: 60000,
    staleTime: 30000,
  })
  const promotion = query.data
  const tiers = eligiblePromotionTiers(promotion, Date.now() / 1000)
  if (!promotion?.banner_enabled || tiers.length === 0) {
    return null
  }
  if (
    props.position === 'console_top' &&
    (isAdminWorkspacePath(pathname) || pathname.startsWith('/billing'))
  ) {
    return null
  }

  const first = tiers[0]
  const top = tiers.at(-1) ?? first
  const promoStorageKey = `${DISMISSED_PROMO_PREFIX}${first.min_amount}-${top.percent_off}`
  let isDismissed = dismissedKey === promoStorageKey
  if (!isDismissed && typeof window !== 'undefined') {
    try {
      isDismissed = window.sessionStorage.getItem(promoStorageKey) === '1'
    } catch {
      /* ignore storage access errors */
    }
  }
  if (isDismissed && props.position === 'console_top') {
    return null
  }

  const position = promotion.banner_position || 'console_top'
  if (position !== 'both' && position !== props.position) return null

  const numberFmt = new Intl.NumberFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language)
  )
  let text = promotion.banner_text
  if (!text && tiers.length > 1) {
    text = t('Top up from {{minimum}} VND and save up to {{percent}}%.', {
      minimum: numberFmt.format(first.min_amount),
      percent: top.percent_off,
    })
  } else if (!text && first.max_discount === 0) {
    text = t('Top up from {{minimum}} VND and save {{percent}}%.', {
      minimum: numberFmt.format(first.min_amount),
      percent: first.percent_off,
    })
  } else if (!text) {
    text = t(
      'Top up from {{minimum}} VND and save {{percent}}% (up to {{cap}} VND).',
      {
        minimum: numberFmt.format(first.min_amount),
        percent: first.percent_off,
        cap: numberFmt.format(first.max_discount),
      }
    )
  }

  const handleDismiss = () => {
    setDismissedKey(promoStorageKey)
    try {
      window.sessionStorage.setItem(promoStorageKey, '1')
    } catch {
      /* ignore storage errors */
    }
  }

  return (
    <div className='bg-primary/10 text-primary relative flex shrink-0 items-center justify-center rounded-md px-8 py-2 text-center text-sm font-medium'>
      <Link to='/billing' className='truncate hover:underline'>
        {text}
      </Link>
      {props.position === 'console_top' && (
        <Button
          type='button'
          variant='ghost'
          size='icon'
          onClick={handleDismiss}
          className='text-primary/80 hover:bg-primary/15 hover:text-primary absolute right-1.5 size-6'
          aria-label={t('Dismiss promotion')}
        >
          <X className='size-3.5' aria-hidden='true' />
        </Button>
      )}
    </div>
  )
}
