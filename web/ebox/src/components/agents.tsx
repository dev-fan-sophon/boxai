import {
  ArrowCounterClockwise,
  ChartLineUp,
  CircleNotch,
  Coins,
  FolderSimple,
  Gift,
  GlobeHemisphereEast,
  ListChecks,
  Lock,
  Microphone,
  PaintBrush,
  Scales,
  SquaresFour,
  UserPlus,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Me } from '../api'
import { agentApi } from '../api-agents'
import type { Agent, AgentDirectory } from '../api-agents'
import { DISTANCE, MOTION, ease, stagger } from '../motion'
import { useTranslated } from '../translation'
import { message } from './box'
import { toast } from './liquid-glass/glass-toast'
import { reduced } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * The team's agents on the home page, grouped by expert team: each a card
 * with what it does as chips and what is live on its desk as counts. Admins
 * see the agents their team removed as outlines they can add back.
 */

/** Each agent's icon and tint; the sidebar can use the same for desks made from these templates. */
export const AGENT_LOOKS: Record<string, { icon: Icon; tone: string }> = {
  payroll: { icon: Coins, tone: 'bg-amber-100 text-amber-700' },
  compliance: { icon: Scales, tone: 'bg-rose-100 text-rose-700' },
  recruiting: { icon: UserPlus, tone: 'bg-violet-100 text-violet-700' },
  recruiting_foreign: { icon: GlobeHemisphereEast, tone: 'bg-sky-100 text-sky-700' },
  studio: { icon: PaintBrush, tone: 'bg-emerald-100 text-emerald-700' },
  talent: { icon: ChartLineUp, tone: 'bg-teal-100 text-teal-700' },
  incentives: { icon: Gift, tone: 'bg-amber-100 text-amber-700' },
  meetings: { icon: Microphone, tone: 'bg-sky-100 text-sky-700' },
}
const FALLBACK = { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }
/** Chips shown before "+N"; the rest open on demand. */
const CHIPS = 3

/** A count with its icon, quiet at zero. */
function Count(props: { icon: Icon; value: number; label: string; accent?: boolean }) {
  const Glyph = props.icon
  return (
    <span
      title={props.label}
      aria-label={props.label}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium tabular-nums ${
        props.value === 0 ? 'text-neutral-300' : props.accent ? 'bg-[#0a7cff]/10 text-[#0a6be0]' : 'bg-ink/[0.04] text-neutral-600'
      }`}
    >
      <Glyph size={13} weight={props.value === 0 ? 'regular' : 'bold'} />
      {props.value}
    </span>
  )
}

function AgentCard(props: { agent: Agent; index: number; onOpen: (spaceId: string) => void }) {
  const { t } = useTranslation()
  const { agent } = props
  const name = useTranslated(agent.name).text
  const [open, setOpen] = useState(false)
  const look = AGENT_LOOKS[agent.icon] ?? FALLBACK
  const Glyph = look.icon
  const space = agent.space
  const chips = open ? agent.capabilities : agent.capabilities.slice(0, CHIPS)
  const more = agent.capabilities.length - CHIPS
  const quiet = reduced()
  return (
    <motion.li
      layout={quiet ? false : 'position'}
      initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.base }}
      animate={{ opacity: 1, y: 0, transition: { ...ease(MOTION.listEnter, quiet), delay: quiet ? 0 : stagger(props.index) } }}
      transition={{ layout: ease(MOTION.collapse, quiet) }}
      className='t-hover group relative flex flex-col gap-3 rounded-[22px] border border-ink/[0.07] bg-surface/80 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_1px_2px_rgba(0,0,0,0.03),0_14px_32px_-20px_rgba(0,0,0,0.22)] backdrop-blur-xl backdrop-saturate-150 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_14px_32px_-20px_rgba(0,0,0,0.6)] [@media(hover:hover)]:hover:border-ink/[0.12] [@media(hover:hover)]:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_18px_40px_-20px_rgba(0,0,0,0.28)]'
    >
      {/* The whole card opens the desk; the chip toggle sits above this layer. */}
      <button
        type='button'
        data-open
        disabled={!space}
        onClick={() => space && props.onOpen(space.id)}
        aria-label={name}
        className='absolute inset-0 rounded-[22px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] disabled:cursor-not-allowed'
      />
      <div className='pointer-events-none flex items-start gap-3'>
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] ${look.tone}`}>
          <Glyph size={22} weight='duotone' />
        </span>
        <span className='flex flex-1 flex-wrap justify-end gap-1 pt-0.5'>
          {space ? (
            <>
              {space.mine > 0 && <Count icon={ListChecks} value={space.mine} label={t('{{count}} waiting for you', { count: space.mine })} accent />}
              <Count icon={ListChecks} value={space.open_tasks} label={t('{{count}} open tasks', { count: space.open_tasks })} />
              <Count icon={FolderSimple} value={space.open_projects} label={t('{{count}} open projects', { count: space.open_projects })} />
            </>
          ) : (
            <span title={t('Ask an admin to share this desk with you')} className='inline-flex items-center gap-1 rounded-full bg-ink/[0.04] px-2 py-0.5 text-[12px] text-neutral-400'>
              <Lock size={12} weight='bold' />
              {t('No access')}
            </span>
          )}
        </span>
      </div>
      <div className='pointer-events-none min-w-0'>
        <h3 className='text-[15px] leading-snug font-semibold tracking-[-0.01em] text-neutral-900'>{name}</h3>
        <p title={agent.summary} className='mt-0.5 truncate text-[13px] text-neutral-500'>
          <TranslatedText text={agent.summary} />
        </p>
      </div>
      <ul className='pointer-events-none mt-auto flex flex-wrap gap-1.5'>
        <AnimatePresence initial={false}>
          {chips.map((chip) => (
            <motion.li
              key={chip}
              initial={quiet ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1, transition: ease(MOTION.listEnter, quiet) }}
              exit={{ opacity: 0, scale: quiet ? 1 : 0.92, transition: ease(MOTION.listExit, quiet) }}
              className='rounded-full border border-ink/[0.06] bg-ink/[0.03] px-2.5 py-1 text-[12px] leading-none text-neutral-600'
            >
              <TranslatedText text={chip} />
            </motion.li>
          ))}
        </AnimatePresence>
        {more > 0 && (
          <li>
            <button
              type='button'
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className='t-press pointer-events-auto relative z-10 rounded-full px-2.5 py-1 text-[12px] leading-none font-medium text-[#0a6be0] [@media(hover:hover)]:hover:bg-[#0a7cff]/10'
            >
              {open ? t('Show less') : `+${more}`}
            </button>
          </li>
        )}
      </ul>
    </motion.li>
  )
}

function MissingCard(props: { agent: Agent; index: number; busy: boolean; onAdd: () => void }) {
  const { t } = useTranslation()
  const look = AGENT_LOOKS[props.agent.icon] ?? FALLBACK
  const Glyph = look.icon
  return (
    <motion.li
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { ...ease(MOTION.listEnter), delay: reduced() ? 0 : stagger(props.index) } }}
      className='flex items-center gap-3 rounded-[22px] border border-dashed border-ink/[0.12] p-4'
    >
      <span className='flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-ink/[0.04] text-neutral-400'>
        <Glyph size={22} weight='duotone' />
      </span>
      <span className='min-w-0 flex-1'>
        <span className='block truncate text-[14px] font-medium text-neutral-500'><TranslatedText text={props.agent.name} /></span>
        <span className='block truncate text-[12px] text-neutral-400'>{t('Removed from your team')}</span>
      </span>
      <button
        type='button'
        disabled={props.busy}
        onClick={props.onAdd}
        className='t-press inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-ink/[0.1] bg-surface px-3 text-[13px] font-medium text-neutral-800 disabled:opacity-50 [@media(hover:hover)]:hover:bg-ink/[0.03]'
      >
        {props.busy ? <CircleNotch size={14} className='t-spinner animate-spin' /> : <ArrowCounterClockwise size={14} weight='bold' />}
        {t('Add back')}
      </button>
    </motion.li>
  )
}

export function AgentGallery(props: { me: Me; onOpenSpace: (spaceId: string) => void }) {
  const { t, i18n } = useTranslation()
  const [directory, setDirectory] = useState<AgentDirectory | null>(null)
  const [failed, setFailed] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const lang = i18n.language

  const load = useCallback(() => {
    agentApi.list(lang).then(
      (data) => {
        setDirectory(data)
        setFailed('')
      },
      (error: unknown) => setFailed(message(error))
    )
  }, [lang])
  useEffect(load, [load])

  const add = async (agent: Agent) => {
    setAdding(agent.id)
    try {
      await agentApi.add(agent.id)
      toast.success(t('{{name}} is back', { name: agent.name }))
      load()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setAdding(null)
    }
  }

  if (!props.me.workspace) return null
  if (failed && !directory) {
    return (
      <p className='text-center text-[13px] text-neutral-500'>
        {t('Could not load your agents.')}{' '}
        <button type='button' onClick={load} className='font-medium text-[#0a6be0]'>
          {t('Try again')}
        </button>
      </p>
    )
  }
  if (!directory) {
    return (
      <div aria-busy className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        {[0, 1, 2].map((index) => (
          <div key={index} className='h-[168px] animate-pulse rounded-[22px] bg-ink/[0.04]' />
        ))}
      </div>
    )
  }

  let index = 0
  return (
    <div className='grid gap-x-4 gap-y-7 sm:grid-cols-2 xl:grid-cols-3'>
      {directory.teams.map((team) => {
        const present = team.agents.filter((agent) => agent.present)
        const missing = directory.can_manage ? team.agents.filter((agent) => !agent.present) : []
        if (present.length === 0 && missing.length === 0) return null
        return (
          <section key={team.id} aria-labelledby={`agent-team-${team.id}`} className='min-w-0'>
            <header className='mb-2.5 flex items-baseline gap-2 px-1'>
              <h2 id={`agent-team-${team.id}`} className='text-[13px] font-semibold tracking-[-0.005em] text-neutral-900'>
                <TranslatedText text={team.name} />
              </h2>
              <span className='text-[12px] text-neutral-400 tabular-nums'>{present.length}</span>
            </header>
            <ul className='grid grid-cols-[minmax(0,1fr)] gap-3'>
              {present.map((agent) => (
                <AgentCard key={agent.id} agent={agent} index={index++} onOpen={props.onOpenSpace} />
              ))}
              {missing.map((agent) => (
                <MissingCard key={agent.id} agent={agent} index={index++} busy={adding === agent.id} onAdd={() => void add(agent)} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
