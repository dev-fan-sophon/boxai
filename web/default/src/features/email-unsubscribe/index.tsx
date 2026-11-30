import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { AlertCircle, CheckCircle2, Mail } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'

import { getUnsubscribeStatus, setUnsubscribed } from './api'

/**
 * Landing page of the unsubscribe link in every campaign email. The signed
 * token in the link identifies the address, so no sign-in is needed.
 */
export function UnsubscribePage(props: { token: string }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const queryKey = ['email-unsubscribe', props.token]

  const statusQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const result = await getUnsubscribeStatus(props.token)
      if (!result.success || !result.data) throw new Error(result.message)
      return result.data
    },
    enabled: Boolean(props.token),
    retry: false,
  })

  const toggleMutation = useMutation({
    mutationFn: (unsubscribed: boolean) =>
      setUnsubscribed(props.token, unsubscribed),
    onSuccess: (result) => {
      if (result.success && result.data) {
        queryClient.setQueryData(queryKey, result.data)
      }
    },
  })

  const status = statusQuery.data
  const invalid = !props.token || statusQuery.isError
  // A bounce or operator block cannot be lifted from this page.
  const blocked = status?.unsubscribed && status.reason !== 'unsubscribe'

  const renderBody = () => {
    if (invalid) {
      return (
        <>
          <IconBadge tone='destructive' size='lg'>
            <AlertCircle weight='duotone' />
          </IconBadge>
          <div className='space-y-1'>
            <h1 className='text-xl font-semibold tracking-tight'>
              {t('This link is not valid')}
            </h1>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Open the unsubscribe link from the email again, or manage notifications in your account.'
              )}
            </p>
          </div>
        </>
      )
    }
    if (statusQuery.isLoading || !status) {
      return (
        <div
          className='flex w-full flex-col items-center gap-3'
          aria-busy='true'
        >
          <Skeleton className='size-12 rounded-full' />
          <Skeleton className='h-6 w-48' />
          <Skeleton className='h-10 w-full rounded-lg' />
        </div>
      )
    }
    if (status.unsubscribed) {
      return (
        <>
          <IconBadge tone='success' size='lg'>
            <CheckCircle2 weight='duotone' />
          </IconBadge>
          <div className='space-y-1'>
            <h1 className='text-xl font-semibold tracking-tight'>
              {t('You are unsubscribed')}
            </h1>
            <p className='text-muted-foreground text-sm'>
              {t(
                '{{email}} will no longer receive marketing emails. Account and security emails are still sent.',
                { email: status.email }
              )}
            </p>
          </div>
          {!blocked && (
            <Button
              variant='outline'
              className='w-full'
              disabled={toggleMutation.isPending}
              onClick={() => toggleMutation.mutate(false)}
            >
              {t('Subscribe again')}
            </Button>
          )}
        </>
      )
    }
    return (
      <>
        <IconBadge tone='primary' size='lg'>
          <Mail weight='duotone' />
        </IconBadge>
        <div className='space-y-1'>
          <h1 className='text-xl font-semibold tracking-tight'>
            {t('Unsubscribe from marketing emails?')}
          </h1>
          <p className='text-muted-foreground text-sm'>
            {t(
              '{{email}} will stop receiving news, offers, and product updates.',
              { email: status.email }
            )}
          </p>
        </div>
        <Button
          size='lg'
          className='w-full'
          disabled={toggleMutation.isPending}
          onClick={() => toggleMutation.mutate(true)}
        >
          {t('Unsubscribe')}
        </Button>
      </>
    )
  }

  return (
    <div className='relative isolate flex w-full justify-center px-4 py-16 sm:py-24'>
      <div
        aria-hidden='true'
        className='bg-brand-glow pointer-events-none absolute top-8 left-1/2 -z-10 size-72 -translate-x-1/2 rounded-full opacity-60 blur-3xl'
      />
      <section className='bg-card ring-border shadow-lifted flex w-full max-w-md flex-col items-center gap-5 rounded-2xl p-6 text-center ring-1 sm:p-8'>
        {renderBody()}
        <Button variant='link' size='sm' render={<Link to='/' />}>
          {t('Back to home')}
        </Button>
      </section>
    </div>
  )
}
