import { ArrowRight, ChatCircleDots, CircleNotch, SquaresFour, UsersThree } from '@phosphor-icons/react'
import { Fragment, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { createTeam } from '../api'
import { GlassButton } from './liquid-glass/glass-button'
import { GlassCard } from './liquid-glass/glass-card'
import { toast } from './liquid-glass/glass-toast'

const STEPS = [
  { label: 'Team', icon: UsersThree },
  { label: 'Space', icon: SquaresFour },
  { label: 'First task', icon: ChatCircleDots },
]

/**
 * Home for someone without a team: desks live in a team, so the first thing
 * Ebox asks for is the team's name, and then it opens the desk templates.
 */
export function NameTeam(props: { onLater: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = name.trim() !== '' && !busy

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      await createTeam(name.trim())
      // Being in a team changes what the whole app shows: start over, on the desk templates.
      window.location.assign('/ebox/s/new')
    } catch (error) {
      setBusy(false)
      toast.error(t('Could not create the team'), { description: t(error instanceof Error ? error.message : String(error)) })
    }
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]'>
      <div className='w-full max-w-md'>
        <ol className='box-reveal mx-auto mb-8 flex max-w-xs items-start' aria-label={t('Getting started')}>
          {STEPS.map((step, index) => (
            <Fragment key={step.label}>
              {index > 0 && <li aria-hidden className='mt-5 h-px flex-1 bg-ink/[0.1]' />}
              <li className='flex w-20 flex-col items-center gap-1.5' aria-current={index === 0 ? 'step' : undefined}>
                <span
                  className={`flex size-10 items-center justify-center rounded-full ${index === 0 ? 'bg-[#0a7cff] text-white shadow-[0_4px_14px_rgba(10,124,255,0.35)]' : 'bg-ink/[0.05] text-neutral-400'}`}
                >
                  <step.icon size={18} weight={index === 0 ? 'fill' : 'regular'} />
                </span>
                <span className={`text-center text-[12px] leading-tight ${index === 0 ? 'font-medium text-neutral-900' : 'text-neutral-500'}`}>{t(step.label)}</span>
              </li>
            </Fragment>
          ))}
        </ol>
        <h2 className='box-reveal mb-6 text-center text-[26px] font-semibold tracking-tight text-neutral-900' style={{ '--i': 1 } as CSSProperties}>
          {t('First, name your team')}
        </h2>
        <form className='box-reveal' style={{ '--i': 2 } as CSSProperties} onSubmit={(event) => void submit(event)}>
          <GlassCard className='flex items-center gap-2 rounded-[26px] p-2'>
            <input
              value={name}
              maxLength={64}
              autoFocus
              disabled={busy}
              aria-label={t('Team name')}
              placeholder={t('For example: Hai Phong Factory')}
              onChange={(event) => setName(event.target.value)}
              className='h-11 min-w-0 flex-1 bg-transparent px-3 text-[16px] text-neutral-900 outline-none placeholder:text-neutral-400'
            />
            <GlassButton
              type='submit'
              size='md'
              material='tinted'
              aria-label={t('Continue')}
              disabled={!ready}
              className='w-10 shrink-0 !px-0 bg-[#0a7cff] text-white disabled:opacity-40'
            >
              {busy ? <CircleNotch size={16} className='animate-spin' /> : <ArrowRight size={16} weight='bold' />}
            </GlassButton>
          </GlassCard>
        </form>
        <p className='box-reveal mt-4 text-center text-[13px] text-neutral-500' style={{ '--i': 3 } as CSSProperties}>
          {t('Desks and teammates live in your team. You can rename it later.')}
        </p>
        <div className='box-reveal mt-2 flex justify-center' style={{ '--i': 3 } as CSSProperties}>
          <button
            type='button'
            onClick={props.onLater}
            className='rounded-full px-3 py-1.5 text-[13px] text-neutral-500 transition-colors duration-150 hover:bg-ink/[0.05] hover:text-neutral-900'
          >
            {t('Not now')}
          </button>
        </div>
      </div>
    </div>
  )
}
