import { MicrophoneSlash, WarningCircle, WifiSlash } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import type { TFunction } from 'i18next'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Problem } from '../api'
import { useFunding } from '../funding'
import { DISTANCE, ease, MOTION, reduced } from '../motion'
import { FRAME_MS } from '../voice'
import type { MicProblem } from '../voice'
import { Button } from './button'
import { problemCopy } from './problem'

/** What every voice feature shows the same way: the sound coming in, and what stands in its way. */

export type VoiceProblem = MicProblem | Problem

/** The last seconds of sound, moving left; flat while nothing is heard. */
export function Wave(props: { level: () => number; bars?: number; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const { level } = props
  const bars = props.bars ?? 36
  useEffect(() => {
    const heights = Array.from({ length: bars }, () => 0)
    const timer = setInterval(() => {
      heights.shift()
      // Speech is quiet on a linear scale: a power below one spreads it over the height.
      heights.push(Math.min(1, level() ** 0.6 * 2))
      heights.forEach((height, index) => ((box.current!.children[index] as HTMLElement).style.transform = `scaleY(${Math.max(0.1, height)})`))
    }, FRAME_MS)
    return () => clearInterval(timer)
  }, [level, bars])
  return (
    <span ref={box} aria-hidden className={`flex h-7 min-w-0 items-center justify-end gap-[3px] overflow-hidden ${props.className ?? ''}`}>
      {Array.from({ length: bars }, (_, index) => (
        <span key={index} className='h-full w-[3px] shrink-0 rounded-full bg-current transition-transform duration-100 ease-linear' style={{ transform: 'scaleY(0.1)' }} />
      ))}
    </span>
  )
}

/** Something in the way of speaking, with at most one thing to press. */
export function VoiceTip(props: { tone?: 'bad' | 'wait'; icon?: ReactNode; title: string; hint?: string; action?: { label: string; onClick: () => void } }) {
  const quiet = reduced()
  const bad = props.tone !== 'wait'
  return (
    <motion.div
      role='status'
      initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.base }}
      animate={{ opacity: 1, y: 0 }}
      transition={ease(MOTION.listEnter, quiet)}
      className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 ${bad ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'}`}
    >
      <span className='shrink-0'>{props.icon ?? <WarningCircle size={20} weight='fill' />}</span>
      <span className='min-w-0 flex-1'>
        <span className='block text-[14px] font-semibold'>{props.title}</span>
        {props.hint && <span className='block text-[13px] leading-snug'>{props.hint}</span>}
      </span>
      {props.action && (
        <Button size='sm' className='shrink-0' onClick={props.action.onClick}>
          {props.action.label}
        </Button>
      )}
    </motion.div>
  )
}

/** Shown while the line is down and the device goes on listening. */
export function OfflineTip() {
  const { t } = useTranslation()
  return <VoiceTip tone='wait' icon={<WifiSlash size={20} weight='fill' />} title={t('The connection dropped. Ebox is still listening.')} hint={t('The words appear once it is back.')} />
}

function voiceCopy(t: TFunction, problem: VoiceProblem, admin: boolean): { title: string; hint: string } {
  if (problem === 'denied') return { title: t('The microphone is not allowed'), hint: t('Allow it for this site in your browser’s settings, next to the address.') }
  if (problem === 'missing') return { title: t('No microphone found'), hint: t('Connect one, or type instead.') }
  return problemCopy(t, problem, admin)
}

/** Why speaking stopped. Trying again helps with everything but an empty balance, which Ebox watches by itself. */
export function ProblemTip(props: { problem: VoiceProblem; onRetry: () => void }) {
  const { t } = useTranslation()
  const { admin } = useFunding()
  const { problem } = props
  const mic = problem === 'denied' || problem === 'missing'
  const again = mic || problem === 'busy' || problem === 'failed'
  return (
    <VoiceTip
      icon={mic ? <MicrophoneSlash size={20} weight='fill' /> : undefined}
      {...voiceCopy(t, problem, admin)}
      action={again ? { label: problem === 'denied' ? t('I allowed it, try again') : t('Try again'), onClick: props.onRetry } : undefined}
    />
  )
}

export const clockOf = (seconds: number) => {
  const whole = Math.floor(seconds)
  const hours = Math.floor(whole / 3600)
  const rest = `${String(Math.floor(whole / 60) % 60).padStart(hours ? 2 : 1, '0')}:${String(whole % 60).padStart(2, '0')}`
  return hours ? `${hours}:${rest}` : rest
}
