import { Buildings, CaretRight, CircleNotch, Files, GearSix, Plus, NotePencil, Plugs, Scroll, SquaresFour, UserCircle, WarningCircle } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { workspaceApi } from '../api'
import type { Me } from '../api'
import { nameColor } from './name-color'

import type { Space, Thread } from '../api'
import type { AgentDirectory } from '../api-agents'
import { GlassButton } from './liquid-glass/glass-button'
import { TranslatedText } from './translatable'
import { rulesWaiting, useRulebook } from './rules'
import { TEMPLATE_LOOKS } from './space'
import { ThreadSearch, ThreadTile } from './thread-search'

/** The pages that are neither a desk nor a conversation. */
export type Page = 'team' | 'settings' | 'me' | 'connections' | 'company' | 'rules' | 'files'
const PAGES: { id: Page; label: string; icon: Icon; tone: string; admin?: true }[] = [
  { id: 'me', label: 'My page', icon: UserCircle, tone: 'bg-[#0a7cff]/10 text-[#0a7cff]' },
  { id: 'files', label: 'All files', icon: Files, tone: 'bg-amber-500/10 text-amber-700' },
  { id: 'company', label: 'Company profile', icon: Buildings, tone: 'bg-emerald-500/10 text-emerald-700' },
  { id: 'rules', label: 'Company rules', icon: Scroll, tone: 'bg-rose-500/10 text-rose-700' },
  { id: 'connections', label: 'Connections', icon: Plugs, tone: 'bg-violet-500/10 text-violet-700', admin: true },
]

function groupOf(thread: Thread, now: number): string {
  if (thread.status === 'running') return 'Running'
  const day = 24 * 60 * 60 * 1000
  if (now - thread.updated_at < day) return 'Today'
  if (now - thread.updated_at < 7 * day) return 'This week'
  return 'Earlier'
}

const ORDER = ['Running', 'Today', 'This week', 'Earlier']
/** What someone is in the middle of stays above the desks, which can fill the whole height. */
const RECENT = ['Running', 'Today']
/** A busy day may not push the desks away either. */
const FEW_TODAY = 5

/** Who you are, what's moving, and this month's spend; settings open from the gear. */
function StatusCard(props: { me: Me; threads: Thread[]; team: boolean; onTeam: () => void; onSettings: () => void }) {
  const { t } = useTranslation()
  const [usage, setUsage] = useState<{ used: number; limit: number; perUnit: number } | null>(null)
  const workspace = props.me.workspace
  useEffect(() => {
    if (!workspace) return
    workspaceApi.self().then(
      (self) => setUsage({ used: self.month_used ?? 0, limit: self.monthly_limit ?? 0, perUnit: self.quota_per_unit || 500000 }),
      () => setUsage(null)
    )
  }, [workspace])
  const running = props.threads.filter((thread) => thread.status === 'running').length
  const failed = props.threads.filter((thread) => thread.status === 'error').length
  const dollars = (quota: number) => `$${(quota / (usage?.perUnit ?? 500000)).toFixed(2)}`
  const share = usage && usage.limit > 0 ? Math.min(1, usage.used / usage.limit) : 0
  return (
    <div className='px-2 pt-2 pb-[max(env(safe-area-inset-bottom),0.5rem)]'>
      <div className='rounded-2xl border border-ink/[0.06] bg-surface/70 p-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)]'>
        {props.me.demo && (
          // The demo has no sign-in: a visitor picks which of its people to be, and the page reloads as them.
          <div className='mb-1.5 px-0.5'>
            <p className='px-1 pb-1 text-[11px] font-medium text-neutral-500'>{t('View the demo as')}</p>
            <div className='flex gap-0.5 rounded-xl bg-ink/[0.05] p-0.5'>
              {props.me.demo.people.map((person) => {
                const current = person.id === props.me.id
                return (
                  <a
                    key={person.id}
                    href={`/as/${person.id}`}
                    aria-current={current ? 'true' : undefined}
                    className='t-hover flex min-w-0 flex-1 items-center justify-center gap-1 rounded-[10px] px-1 py-1 text-[12px] text-neutral-600 hover:text-neutral-900 aria-[current=true]:bg-surface aria-[current=true]:font-medium aria-[current=true]:text-neutral-900 aria-[current=true]:shadow-[0_1px_2px_rgba(0,0,0,0.08)] aria-[current=true]:transition-none!'
                  >
                    <span className='size-1.5 shrink-0 rounded-full' style={{ background: nameColor(person.id) }} />
                    <span className='truncate'>{person.username}</span>
                  </a>
                )
              })}
            </div>
          </div>
        )}
        <div className='flex items-center gap-1'>
          <button
            type='button'
            onClick={props.onTeam}
            aria-current={props.team ? 'page' : undefined}
            className='t-hover flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left hover:bg-ink/[0.04] aria-[current=page]:bg-ink/[0.05] aria-[current=page]:transition-none!'
          >
            <span
              className='flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white'
              style={{ background: nameColor(props.me.id) }}
            >
              {props.me.username.slice(0, 1).toUpperCase()}
            </span>
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-[13px] font-medium text-neutral-900'>{props.me.username}</span>
              <span className='block truncate text-[12px] text-neutral-500'>
                {workspace ? <><TranslatedText text={workspace.name} /> · {workspace.role === 'admin' ? t('Admin') : t('Member')}</> : t('Team')}
              </span>
            </span>
            <CaretRight size={12} className='shrink-0 text-neutral-400' />
          </button>
          <button
            type='button'
            aria-label={t('Settings')}
            onClick={props.onSettings}
            className='t-press t-press--icon group flex size-8 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-900'
          >
            <GearSix size={16} className='transition-transform duration-500 ease-out group-hover:rotate-90' />
          </button>
        </div>
        <div className='mt-1.5 flex items-center gap-3 px-1.5 text-[12px] text-neutral-500 tabular-nums'>
          <span className='flex items-center gap-1.5'>
            <span className={`size-1.5 rounded-full ${running > 0 ? 'box-live bg-[#0a7cff]' : 'bg-neutral-300'}`} />
            {t('{{count}} running', { count: running })}
          </span>
          {failed > 0 && (
            <span className='flex items-center gap-1 text-rose-600'>
              <WarningCircle size={12} weight='fill' />
              {t('{{count}} failed', { count: failed })}
            </span>
          )}
          {usage && <span className='ml-auto'>{usage.limit > 0 ? `${dollars(usage.used)} / ${dollars(usage.limit)}` : t('{{amount}} this month', { amount: dollars(usage.used) })}</span>}
        </div>
        {usage && usage.limit > 0 && (
          <div className='mx-1.5 mt-1.5 mb-0.5 h-1 overflow-hidden rounded-full bg-ink/[0.06]' aria-hidden>
            <div
              className={`box-bar h-full origin-left rounded-full ${share > 0.9 ? 'bg-rose-500' : share > 0.7 ? 'bg-amber-500' : 'bg-[#0a7cff]'}`}
              style={{ width: `${Math.max(share * 100, 2)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

const FOLDED = 'ebox-boards-folded'
function foldedBoards(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? '[]')
    return Array.isArray(stored) ? stored.map(String) : []
  } catch {
    return []
  }
}

/** The team's desks under the same boards as the home page; a desk on two boards shows on both. */
function Desks(props: { spaces: Space[]; directory: AgentDirectory | null; current: string | null; onSpace: (id: string) => void }) {
  const { t } = useTranslation()
  const [folded, setFolded] = useState(foldedBoards)
  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((item) => item !== id) : [...folded, id]
    localStorage.setItem(FOLDED, JSON.stringify(next))
    setFolded(next)
  }
  const boards = (props.directory?.boards ?? []).map((board) => ({
    id: board.id,
    name: board.name,
    spaces: board.groups.flatMap((group) => group.agents).flatMap((agent) => props.spaces.filter((space) => space.template === agent)),
  }))
  const placed = new Set(boards.flatMap((board) => board.spaces.map((space) => space.id)))
  const sections = [...boards, { id: 'other', name: '', spaces: props.spaces.filter((space) => !placed.has(space.id)) }].filter((section) => section.spaces.length > 0)
  return sections.map((section) => {
    // The desk being read stays in sight, even on a folded board.
    const open = !folded.includes(section.id)
    const shown = open ? section.spaces : section.spaces.filter((space) => space.id === props.current)
    return (
      <div key={section.id} className='mb-1'>
        {sections.length > 1 && (
          <button type='button' aria-expanded={open} onClick={() => fold(section.id)} className='t-hover flex w-full items-center gap-1 rounded-lg px-3 py-1 text-left text-[12px] text-neutral-500 hover:text-neutral-900'>
            <span className='min-w-0 truncate'>{section.name ? <TranslatedText text={section.name} /> : t('Other desks')}</span>
            <CaretRight size={10} weight='bold' className={`shrink-0 transition-[rotate] duration-(--motion-collapse) ease-out ${open ? 'rotate-90' : ''}`} />
          </button>
        )}
        <ul>
          {shown.map((space) => {
            // A blank desk gets a plain tile: the template picker's plus would read as an add button here.
            const look = (space.template && TEMPLATE_LOOKS[space.template]) || { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }
            const current = space.id === props.current
            return (
              <li key={space.id}>
                <button
                  type='button'
                  onClick={() => props.onSpace(space.id)}
                  aria-current={current ? 'page' : undefined}
                  className='t-hover flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[14px] text-neutral-700 hover:bg-ink/[0.04] aria-[current=page]:bg-ink/[0.06] aria-[current=page]:text-neutral-900 aria-[current=page]:transition-none!'
                >
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-lg ${look.tone}`}>
                    <look.icon size={14} weight={current ? 'fill' : 'regular'} />
                  </span>
                  <span className='min-w-0 flex-1 truncate'><TranslatedText text={space.name} /></span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    )
  })
}

/** Threads grouped by what needs attention: running work first, then by recency. */
export function Sidebar({
  me,
  threads,
  current,
  page,
  onPage,
  onOpen,
  onNew,
  spaces,
  directory,
  currentSpace,
  onSpace,
}: {
  spaces: Space[]
  /** The boards the desks sit on; null until they load. */
  directory: AgentDirectory | null
  currentSpace: string | null
  onSpace: (id: string) => void
  threads: Thread[]
  me: Me
  current: string | null
  page: Page | null
  onPage: (page: Page) => void
  onOpen: (id: string) => void
  onNew: () => void
}) {
  const { t } = useTranslation()
  const teamName = me.workspace?.name ?? null
  const waiting = rulesWaiting(useRulebook(me.workspace?.status === 1 && me.workspace.role === 'admin').book)
  const [allToday, setAllToday] = useState(false)
  const now = Date.now()
  const groups = new Map<string, Thread[]>()
  for (const thread of threads) {
    const group = groupOf(thread, now)
    groups.set(group, [...(groups.get(group) ?? []), thread])
  }

  const conversations = (shown: string[]) =>
    shown.filter((group) => groups.has(group)).map((group) => (
      <section key={group} className='mt-3'>
        <h2 className='px-3 pb-1 text-[12px] font-medium text-neutral-500'>{t(group)}</h2>
        <ul>
          {(group === 'Today' && !allToday ? groups.get(group)!.slice(0, FEW_TODAY) : groups.get(group)!).map((thread) => (
            <li key={thread.id}>
              <button
                type='button'
                onClick={() => onOpen(thread.id)}
                aria-current={thread.id === current ? 'page' : undefined}
                className='t-hover flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[14px] text-neutral-700 hover:bg-ink/[0.04] aria-[current=page]:bg-ink/[0.06] aria-[current=page]:text-neutral-900 aria-[current=page]:transition-none!'
              >
                <ThreadTile space={thread.space} spaces={spaces} />
                <span className='min-w-0 flex-1 truncate'>
                  <TranslatedText text={thread.title} />
                </span>
                {thread.number != null && <span className='shrink-0 text-[12px] text-neutral-400 tabular-nums'>#{thread.number}</span>}
                {thread.status === 'running' && (
                  <CircleNotch size={14} className='shrink-0 animate-spin text-[#0a7cff]' aria-label={t('Running')} />
                )}
                {thread.status === 'error' && (
                  <WarningCircle size={14} weight='fill' className='shrink-0 text-rose-500' aria-label={t('Failed')} />
                )}
              </button>
            </li>
          ))}
        </ul>
        {group === 'Today' && !allToday && groups.get(group)!.length > FEW_TODAY && (
          <button type='button' onClick={() => setAllToday(true)} className='t-hover w-full rounded-xl px-3 py-1.5 text-left text-[13px] text-neutral-500 hover:bg-ink/[0.04]'>
            {t('{{count}} more', { count: groups.get(group)!.length - FEW_TODAY })}
          </button>
        )}
      </section>
    ))

  return (
    <nav aria-label={t('Tasks')} className='flex h-full flex-col'>
      <div className='flex items-center justify-between px-4 pt-4 pb-3'>
        <a href='/' className='flex items-center gap-2 text-[15px] font-semibold text-neutral-900'>
          <img src='/ebox/logo.png' alt='' className='size-6 rounded-md' />
          Ebox
        </a>
        <GlassButton
          size='sm'
          aria-label={t('New conversation')}
          className='w-8 !px-0'
          onClick={onNew}
        >
          <NotePencil size={16} />
        </GlassButton>
      </div>
      <ThreadSearch spaces={spaces} current={current} onOpen={onOpen}>
      <div className='min-h-0 flex-1 overflow-y-auto px-2 pb-4'>
        {PAGES.filter((item) => teamName && (!item.admin || me.workspace?.role === 'admin')).map((item) => (
          <button
            key={item.id}
            type='button'
            onClick={() => onPage(item.id)}
            aria-current={page === item.id ? 'page' : undefined}
            className='t-hover mb-1 flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[14px] text-neutral-700 hover:bg-ink/[0.04] aria-[current=page]:bg-ink/[0.06] aria-[current=page]:text-neutral-900 aria-[current=page]:transition-none!'
          >
            <span className={`flex size-6 shrink-0 items-center justify-center rounded-lg ${item.tone}`}>
              <item.icon size={15} weight={page === item.id ? 'fill' : 'regular'} />
            </span>
            <span className='min-w-0 flex-1 truncate'>{t(item.label)}</span>
            {item.id === 'rules' && waiting > 0 && (
              <span aria-label={t('{{count}} to confirm', { count: waiting })} className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-white tabular-nums'>
                {waiting}
              </span>
            )}
          </button>
        ))}
        {conversations(RECENT)}
        {teamName && (
          <section className='mt-3'>
            <div className='flex items-center justify-between pr-1'>
              <h2 className='px-3 pb-1 text-[12px] font-medium text-neutral-500'>{t('Spaces')}</h2>
              <button
                type='button'
                aria-label={t('New space')}
                onClick={() => onSpace('new')}
                className='t-press t-press--icon rounded-full p-1 text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-900'
              >
                <Plus size={14} />
              </button>
            </div>
            {spaces.length === 0 && <p className='px-3 pb-2 text-[12px] text-neutral-500'>{t('Create a space to work on a goal with your team.')}</p>}
            <Desks spaces={spaces} directory={directory} current={currentSpace} onSpace={onSpace} />
          </section>
        )}
        {threads.length === 0 && (
          <p className='px-3 py-6 text-[13px] text-neutral-500'>{t('Your conversations appear here.')}</p>
        )}
        {conversations(ORDER.filter((group) => !RECENT.includes(group)))}
      </div>
      </ThreadSearch>
      <StatusCard me={me} threads={threads} team={page === 'team'} onTeam={() => onPage('team')} onSettings={() => onPage('settings')} />
    </nav>
  )
}
