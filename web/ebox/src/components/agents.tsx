import {
  Armchair,
  Buildings,
  CalendarCheck,
  Car,
  CaretRight,
  ChartLineUp,
  ChartPieSlice,
  CircleNotch,
  Coins,
  Factory,
  Confetti,
  Gift,
  GlobeHemisphereEast,
  GraduationCap,
  Handshake,
  IdentificationBadge,
  IdentificationCard,
  Lock,
  Microphone,
  Package,
  PaintBrush,
  Plus,
  Receipt,
  Scales,
  ShieldCheck,
  SquaresFour,
  Stamp,
  TreeStructure,
  UserMinus,
  UserPlus,
  Wallet,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { agentApi } from '../api-agents'
import type { Agent, AgentDirectory, Board } from '../api-agents'
import { useTranslatedMap } from '../translation'
import { message } from './box'
import { Segmented } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { TranslatedText } from './translatable'

/**
 * Every desk Ebox offers, on three boards by the kind of work, so nobody has
 * to guess what a desk is called. A desk the team has shows what is live on
 * it; one it does not have is a line with its name and purpose, and an admin's
 * tap makes it.
 */

/** Each desk's icon and tint, by its template. */
export const AGENT_LOOKS: Record<string, { icon: Icon; tone: string }> = {
  workforce: { icon: TreeStructure, tone: 'bg-violet-100 text-violet-700' },
  recruiting: { icon: UserPlus, tone: 'bg-violet-100 text-violet-700' },
  recruiting_foreign: { icon: GlobeHemisphereEast, tone: 'bg-sky-100 text-sky-700' },
  training: { icon: GraduationCap, tone: 'bg-emerald-100 text-emerald-700' },
  talent: { icon: ChartLineUp, tone: 'bg-teal-100 text-teal-700' },
  payroll: { icon: Coins, tone: 'bg-amber-100 text-amber-700' },
  incentives: { icon: Gift, tone: 'bg-amber-100 text-amber-700' },
  leave: { icon: CalendarCheck, tone: 'bg-sky-100 text-sky-700' },
  onboarding: { icon: IdentificationCard, tone: 'bg-teal-100 text-teal-700' },
  contracts: { icon: Handshake, tone: 'bg-emerald-100 text-emerald-700' },
  relations: { icon: UserMinus, tone: 'bg-rose-100 text-rose-700' },
  admin: { icon: Buildings, tone: 'bg-sky-100 text-sky-700' },
  facilities: { icon: Armchair, tone: 'bg-teal-100 text-teal-700' },
  purchasing: { icon: Receipt, tone: 'bg-amber-100 text-amber-700' },
  expenses: { icon: Wallet, tone: 'bg-emerald-100 text-emerald-700' },
  vehicles: { icon: Car, tone: 'bg-sky-100 text-sky-700' },
  assets: { icon: Package, tone: 'bg-violet-100 text-violet-700' },
  meetings: { icon: Microphone, tone: 'bg-sky-100 text-sky-700' },
  visitors: { icon: IdentificationBadge, tone: 'bg-emerald-100 text-emerald-700' },
  policies: { icon: Stamp, tone: 'bg-rose-100 text-rose-700' },
  safety: { icon: ShieldCheck, tone: 'bg-emerald-100 text-emerald-700' },
  culture: { icon: Confetti, tone: 'bg-rose-100 text-rose-700' },
  costs: { icon: ChartPieSlice, tone: 'bg-teal-100 text-teal-700' },
  production: { icon: Factory, tone: 'bg-sky-100 text-sky-700' },
  studio: { icon: PaintBrush, tone: 'bg-emerald-100 text-emerald-700' },
  compliance: { icon: Scales, tone: 'bg-rose-100 text-rose-700' },
}
const FALLBACK = { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }

const CARD =
  'rounded-[22px] border border-ink/[0.07] bg-surface/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_1px_2px_rgba(0,0,0,0.03),0_14px_32px_-20px_rgba(0,0,0,0.22)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_14px_32px_-20px_rgba(0,0,0,0.6)]'

/** Which board the reader looked at last. */
const BOARD = 'ebox-board'

/** The boards as tabs; the choice stays for the next visit. */
export function useBoard(boards: Board[]): [Board | undefined, (id: string) => void] {
  const [id, setId] = useState(() => localStorage.getItem(BOARD) ?? '')
  return [
    boards.find((board) => board.id === id) ?? boards[0],
    (next) => {
      localStorage.setItem(BOARD, next)
      setId(next)
    },
  ]
}

export function BoardTabs(props: { boards: Board[]; value: string; onChange: (id: string) => void; className?: string }) {
  const { t } = useTranslation()
  const tr = useTranslatedMap(props.boards.map((board) => board.name))
  return <Segmented label={t('Kinds of work')} value={props.value} onChange={props.onChange} className={props.className} options={props.boards.map((board) => ({ value: board.id, label: tr(board.name) }))} />
}

function DeskLine(props: { agent: Agent; canAdd: boolean; busy: boolean; disabled: boolean; onOpen: () => void; onAdd: () => void }) {
  const { t } = useTranslation()
  const { agent } = props
  const look = AGENT_LOOKS[agent.icon] ?? FALLBACK
  const space = agent.space
  const locked = agent.present && !space
  return (
    <li>
      <button
        type='button'
        data-open
        disabled={locked || props.disabled || (!agent.present && !props.canAdd)}
        title={locked ? t('Ask an admin to share this desk with you') : agent.summary}
        onClick={space ? props.onOpen : props.onAdd}
        className='t-hover flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0a7cff] enabled:[@media(hover:hover)]:hover:bg-ink/[0.04]'
      >
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-[13px] ${agent.present ? look.tone : 'border border-dashed border-ink/[0.16] text-neutral-500'}`}>
          <look.icon size={20} weight='duotone' />
        </span>
        <span className='min-w-0 flex-1'>
          <span className={`block truncate text-[14px] font-medium ${agent.present ? 'text-neutral-900' : 'text-neutral-600'}`}>
            <TranslatedText text={space?.name ?? agent.name} />
          </span>
          <span className='block truncate text-[12px] text-neutral-500'>
            {agent.capabilities.slice(0, 3).map((item, index) => (
              <span key={item}>
                {index > 0 && ' · '}
                <TranslatedText text={item} />
              </span>
            ))}
          </span>
        </span>
        {props.busy ? (
          <CircleNotch size={16} className='t-spinner shrink-0 animate-spin text-[#0a7cff]' aria-label={t('Opening…')} />
        ) : locked ? (
          <Lock size={14} className='shrink-0 text-neutral-400' aria-label={t('No access')} />
        ) : !agent.present ? (
          <span className='flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#0a6be0]'>
            <Plus size={12} weight='bold' />
            {t('Open desk')}
          </span>
        ) : space!.mine > 0 ? (
          <span title={t('{{count}} waiting for you', { count: space!.mine })} className='flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0a7cff] px-1.5 text-[12px] font-semibold text-white tabular-nums'>
            {space!.mine}
          </span>
        ) : space!.open_tasks > 0 ? (
          <span title={t('{{count}} open tasks', { count: space!.open_tasks })} className='flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.06] px-1.5 text-[12px] font-medium text-neutral-600 tabular-nums'>
            {space!.open_tasks}
          </span>
        ) : (
          <CaretRight size={14} className='shrink-0 text-neutral-300' />
        )}
      </button>
    </li>
  )
}

export function AgentGallery(props: { directory: AgentDirectory | 'failed' | null; onRetry: () => void; onOpenSpace: (spaceId: string) => void }) {
  const { t } = useTranslation()
  const { directory } = props
  const [adding, setAdding] = useState<string | null>(null)
  const [board, choose] = useBoard(directory && directory !== 'failed' ? directory.boards : [])

  const add = async (agent: Agent) => {
    setAdding(agent.id)
    try {
      props.onOpenSpace((await agentApi.add(agent.id)).id)
    } catch (error) {
      toast.error(t(message(error)))
      setAdding(null)
    }
  }

  if (directory === 'failed') {
    return (
      <p className='text-center text-[13px] text-neutral-500'>
        {t('Could not load your agents.')}{' '}
        <button type='button' onClick={props.onRetry} className='font-medium text-[#0a6be0]'>
          {t('Try again')}
        </button>
      </p>
    )
  }
  if (!directory || !board) {
    return (
      <div aria-busy className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        {[0, 1, 2].map((index) => (
          <div key={index} className='h-[132px] animate-pulse rounded-[22px] bg-ink/[0.04]' />
        ))}
      </div>
    )
  }
  const groups = board.groups
    .map((group) => ({ ...group, agents: group.agents.flatMap((id) => directory.agents.find((agent) => agent.id === id && (agent.present || directory.can_manage)) ?? []) }))
    .filter((group) => group.agents.length > 0)
  return (
    <div>
      <div className='mb-4 flex justify-center'>
        <BoardTabs boards={directory.boards} value={board.id} onChange={choose} className='max-w-full' />
      </div>
      {groups.length === 0 && <p className='py-6 text-center text-[13px] text-neutral-500'>{t('Your admin has not opened a desk here yet.')}</p>}
      <div key={board.id} className='gap-3 sm:columns-2 lg:columns-3'>
        {groups.map((group, index) => (
          <section key={group.id} className={`box-reveal mb-3 break-inside-avoid p-1.5 ${CARD}`} style={{ '--i': index } as CSSProperties}>
            {(groups.length > 1 || group.agents.length === 1) && (
              <h2 className='px-2.5 pt-2 pb-1 text-[12px] font-medium text-neutral-500'>
                <TranslatedText text={group.name} />
              </h2>
            )}
            <ul>
              {group.agents.map((agent) => (
                <DeskLine key={agent.id} agent={agent} canAdd={directory.can_manage} busy={adding === agent.id} disabled={adding !== null} onOpen={() => props.onOpenSpace(agent.space!.id)} onAdd={() => void add(agent)} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
