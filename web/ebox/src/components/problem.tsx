import { ArrowClockwise, CircleNotch, HourglassMedium, Wallet, WarningCircle } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { Problem } from '../api'
import { checkFunding, isFunding, useFunding } from '../funding'
import { MOTION, ease, reduced } from '../motion'
import { refreshTranslations } from '../translation'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'

/**
 * Every place Ebox calls a model fails for one of a few reasons. This file
 * says each of them the same way everywhere: what happened, and what the
 * person reading can do about it.
 */

/** What happened and what to do, for the team's admin or for anyone else. */
export function problemCopy(t: TFunction, problem: Problem, admin: boolean): { title: string; hint: string } {
  switch (problem) {
    case 'team_balance':
      return {
        title: t('The team’s balance is used up'),
        hint: admin
          ? t('Contact BoxAI to top up. Ebox continues by itself as soon as there is balance.')
          : t('Ask your team’s admin to top up. Ebox continues by itself as soon as there is balance.'),
      }
    case 'member_limit':
      return {
        title: t('You have reached your limit for this month'),
        hint: admin ? t('Raise it on the Team page, and Ebox continues by itself.') : t('Ask your team’s admin to raise it. Ebox continues by itself once they do.'),
      }
    case 'team_off':
      return { title: t('This team is disabled'), hint: t('Contact BoxAI support.') }
    case 'balance':
      return { title: t('Your balance is used up'), hint: t('Top up in your BoxAI wallet, then try again.') }
    case 'busy':
      return { title: t('The model is busy right now'), hint: t('Nothing was lost. Try again in a moment.') }
    case 'failed':
      return { title: t('This did not go through'), hint: t('Try again. If it keeps happening, tell your team’s admin.') }
  }
}

/**
 * Shown once for the whole of Ebox while it cannot pay for its work. It also
 * keeps the answer current: it looks when the page comes back into view and
 * while the problem lasts, and picks the work up when it is gone.
 */
export function FundingNotice(props: { teamId: number | undefined; onTeam: () => void }) {
  const { t } = useTranslation()
  const { problem, admin, restored, resumed } = useFunding()
  const [looking, setLooking] = useState(false)

  useEffect(() => {
    if (props.teamId === undefined) return
    void checkFunding()
    const look = () => {
      if (document.visibilityState === 'visible') void checkFunding()
    }
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [props.teamId])
  useEffect(() => {
    if (!problem) return
    const timer = setInterval(() => void checkFunding(), 45_000)
    return () => clearInterval(timer)
  }, [problem])
  useEffect(() => {
    if (restored === 0) return
    // Texts that could not be translated are asked for again.
    refreshTranslations()
    toast.success(t('There is balance again'), { description: resumed > 0 ? t('Ebox is reading the documents that waited.') : t('Ebox continues where it stopped.') })
  }, [restored, resumed, t])

  const copy = problem && problemCopy(t, problem, admin)
  const quiet = reduced()
  return (
    <AnimatePresence initial={false}>
      {copy && (
        <motion.div
          key='funding'
          role='status'
          initial={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={quiet ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={ease(MOTION.collapse, quiet)}
          className='shrink-0 overflow-hidden'
        >
          <div className='mx-3 mt-[max(env(safe-area-inset-top),0.75rem)] flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-500/20 bg-amber-50 px-3.5 py-2.5 md:mx-6'>
            <span className='flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700'>
              <Wallet size={16} weight='fill' />
            </span>
            <span className='min-w-0 flex-1 basis-56'>
              <span className='block text-[13px] font-semibold text-amber-900'>{copy.title}</span>
              <span className='block text-[12px] leading-snug text-amber-800'>{copy.hint}</span>
            </span>
            <span className='flex shrink-0 gap-2'>
              {admin && problem !== 'team_off' && (
                <Button size='sm' onClick={props.onTeam}>
                  {t('Open Team')}
                </Button>
              )}
              <Button
                size='sm'
                disabled={looking}
                onClick={() => {
                  setLooking(true)
                  void checkFunding().finally(() => setLooking(false))
                }}
              >
                {looking ? <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' /> : <ArrowClockwise size={14} className='mr-1.5' />}
                {t('Check again')}
              </Button>
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * One piece of work that did not go through: `what` names it, the problem
 * says why. While Ebox as a whole waits for balance there is nothing to
 * press; otherwise the person can ask again.
 */
export function ProblemNote(props: { what: string; problem: Problem | null | undefined; retry?: string; busy?: boolean; onRetry?: () => void }) {
  const { t } = useTranslation()
  const funding = useFunding()
  const problem = props.problem ?? null
  // While Ebox cannot pay, asking again would only be refused: the notice above says what to do.
  const waits = funding.problem !== null
  const copy = funding.problem
    ? problemCopy(t, funding.problem, funding.admin)
    : !problem
      ? null
      : isFunding(problem)
        ? { title: t('There was not enough balance at the time'), hint: t('You can try again now.') }
        : problemCopy(t, problem, funding.admin)
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-2.5 ${waits ? 'bg-amber-50' : 'bg-neutral-50'}`}>
      <span className={`mt-0.5 shrink-0 self-start ${waits ? 'text-amber-600' : 'text-neutral-500'}`}>
        {waits ? <HourglassMedium size={16} weight='fill' /> : <WarningCircle size={16} weight='fill' />}
      </span>
      <span className='min-w-0 flex-1 basis-48'>
        <span className={`block text-[13px] font-medium ${waits ? 'text-amber-900' : 'text-neutral-800'}`}>{props.what}</span>
        {copy && (
          <span className={`block text-[12px] leading-snug ${waits ? 'text-amber-800' : 'text-neutral-500'}`}>
            {copy.title}
            <span aria-hidden> · </span>
            {copy.hint}
          </span>
        )}
      </span>
      {props.onRetry && !waits && (
        <Button size='sm' disabled={props.busy} onClick={props.onRetry}>
          {props.busy ? <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' /> : <ArrowClockwise size={14} className='mr-1.5' />}
          {props.retry ?? t('Try again')}
        </Button>
      )}
    </div>
  )
}
