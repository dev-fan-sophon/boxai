import { CaretRight, CircleNotch, GearSix, Plus, NotePencil, SquaresFour, WarningCircle } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { disablePush, enablePush, pushState } from '../push'
import type { PushState } from '../push'
import { LANGUAGES, workspaceApi } from '../api'
import type { Language, Me } from '../api'
import { GlassDialog, GlassDialogContent, GlassDialogFooter, GlassDialogClose, GlassDialogTitle, GlassDialogTrigger } from './liquid-glass/glass-dialog'
import { nameColor } from './name-color'
import { chooseLanguage, interfaceLanguage, readerLanguage } from '../translation'
import { Switch } from './liquid-glass/controls/Switch'
import { toast } from './liquid-glass/glass-toast'

import type { Space, Thread } from '../api'
import { GlassButton } from './liquid-glass/glass-button'
import { TranslatedText } from './translatable'

function groupOf(thread: Thread, now: number): string {
  if (thread.status === 'running') return 'Running'
  const day = 24 * 60 * 60 * 1000
  if (now - thread.updated_at < day) return 'Today'
  if (now - thread.updated_at < 7 * day) return 'This week'
  return 'Earlier'
}

const ORDER = ['Running', 'Today', 'This week', 'Earlier']

/** The notifications toggle: tells the user when a task finishes or needs them. */
function Notifications() {
  const { t } = useTranslation()
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void pushState().then(setState, () => setState('unsupported'))
  }, [])
  if (!state || state === 'unsupported') return null
  const change = async (on: boolean) => {
    setBusy(true)
    try {
      setState(on ? await enablePush() : await disablePush())
    } catch (error) {
      toast.error(t('Could not change notifications'), { description: error instanceof Error ? error.message : '' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='border-t border-black/[0.08] pt-3'>
      {state === 'needs-install' ? (
        <p className='text-[12px] leading-snug text-neutral-500'>
          {t('To get notifications on iPhone, tap Share, then Add to Home Screen, and open Ebox from there.')}
        </p>
      ) : (
        <>
          <div className='[&>div]:flex [&>div]:justify-between'>
          <Switch
            size='sm'
            labelSide='left'
            checked={state === 'on'}
            disabled={busy || state === 'denied'}
            onChange={(on) => void change(on)}
            label={t('Notifications')}
          />
          </div>
          <p className='mt-1 text-[12px] leading-snug text-neutral-500'>
            {state === 'denied'
              ? t('Notifications are blocked in your browser settings.')
              : t('Get notified when a task finishes or needs your answer.')}
          </p>
        </>
      )}
    </div>
  )
}

const NATIVE: Record<Language, string> = { en: 'English', vi: 'Tiếng Việt', zh: '中文', fr: 'Français', ru: 'Русский', ja: '日本語' }

/** The reader's language, and whether teammates' writing is translated into it. */
function LanguageSettings() {
  const { t } = useTranslation()
  const [lang, setLang] = useState<Language>(interfaceLanguage)
  const [on, setOn] = useState(() => readerLanguage().on)
  const save = async (next: Language, translate: boolean) => {
    setLang(next)
    setOn(translate)
    try {
      await chooseLanguage(next, translate)
    } catch (error) {
      toast.error(t('Could not save your language'), { description: error instanceof Error ? error.message : '' })
    }
  }
  return (
    <div className='pb-3'>
      <label className='flex items-center justify-between gap-2 text-[14px] text-neutral-800'>
        {t('Language')}
        <select
          value={lang}
          onChange={(event) => void save(event.target.value as Language, on)}
          className='rounded-full border-0 bg-black/[0.05] px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[#0a7cff]/40'
        >
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {NATIVE[code]}
            </option>
          ))}
        </select>
      </label>
      <div className='mt-3 [&>div]:flex [&>div]:justify-between'>
        <Switch size='sm' labelSide='left' checked={on} onChange={(next) => void save(lang, next)} label={t('Translate teammates’ messages')} />
      </div>
      <p className='mt-1 text-[12px] leading-snug text-neutral-500'>{t('Messages, answers, and the Box show in your language. The original is what counts.')}</p>
    </div>
  )
}

/** Who you are, what's moving, and this month's spend; settings open from the gear. */
function StatusCard(props: { me: Me; threads: Thread[]; team: boolean; onTeam: () => void }) {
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
      <div className='rounded-2xl border border-black/[0.06] bg-white/70 p-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)]'>
        <div className='flex items-center gap-1'>
          <button
            type='button'
            onClick={props.onTeam}
            aria-current={props.team ? 'page' : undefined}
            className='flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition-colors duration-150 hover:bg-black/[0.04] aria-[current=page]:bg-black/[0.05]'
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
                {workspace ? `${workspace.name} · ${workspace.role === 'admin' ? t('Admin') : t('Member')}` : t('Team')}
              </span>
            </span>
            <CaretRight size={12} className='shrink-0 text-neutral-400' />
          </button>
          <GlassDialog>
            <GlassDialogTrigger asChild>
              <button
                type='button'
                aria-label={t('Settings')}
                className='flex size-8 shrink-0 items-center justify-center rounded-full text-neutral-500 transition-colors duration-150 hover:bg-black/[0.05] hover:text-neutral-900'
              >
                <GearSix size={17} />
              </button>
            </GlassDialogTrigger>
            <GlassDialogContent>
              <GlassDialogTitle>{t('Settings')}</GlassDialogTitle>
              <div>
                <LanguageSettings />
                <Notifications />
              </div>
              <GlassDialogFooter>
                <GlassDialogClose variant='solid'>{t('Close')}</GlassDialogClose>
              </GlassDialogFooter>
            </GlassDialogContent>
          </GlassDialog>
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
          <div className='mx-1.5 mt-1.5 mb-0.5 h-1 overflow-hidden rounded-full bg-black/[0.06]' aria-hidden>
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

/** Threads grouped by what needs attention: running work first, then by recency. */
export function Sidebar({
  me,
  threads,
  current,
  team,
  onOpen,
  onNew,
  onTeam,
  spaces,
  currentSpace,
  onSpace,
}: {
  spaces: Space[]
  currentSpace: string | null
  onSpace: (id: string) => void
  threads: Thread[]
  me: Me
  current: string | null
  team: boolean
  onOpen: (id: string) => void
  onNew: () => void
  onTeam: () => void
}) {
  const { t } = useTranslation()
  const teamName = me.workspace?.name ?? null
  const now = Date.now()
  const groups = new Map<string, Thread[]>()
  for (const thread of threads) {
    const group = groupOf(thread, now)
    groups.set(group, [...(groups.get(group) ?? []), thread])
  }

  return (
    <nav aria-label={t('Tasks')} className='flex h-full flex-col'>
      <div className='flex items-center justify-between px-4 pt-4 pb-3'>
        <a href='/' className='flex items-center gap-2 text-[15px] font-semibold text-neutral-900'>
          <img src='/ebox/logo.png' alt='' className='size-6 rounded-md' />
          Ebox
        </a>
        <GlassButton
          size='sm'
          aria-label={t('New task')}
          className='w-8 !px-0'
          onClick={onNew}
        >
          <NotePencil size={16} />
        </GlassButton>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto px-2 pb-4'>
        {teamName && (
          <section className='mt-1'>
            <div className='flex items-center justify-between pr-1'>
              <h2 className='px-3 pb-1 text-[12px] font-medium text-neutral-500'>{t('Spaces')}</h2>
              <button
                type='button'
                aria-label={t('New space')}
                onClick={() => onSpace('new')}
                className='rounded-full p-1 text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-900'
              >
                <Plus size={14} />
              </button>
            </div>
            {spaces.length === 0 && <p className='px-3 pb-2 text-[12px] text-neutral-500'>{t('Create a space to work on a goal with your team.')}</p>}
            <ul>
              {spaces.map((space) => (
                <li key={space.id}>
                  <button
                    type='button'
                    onClick={() => onSpace(space.id)}
                    aria-current={space.id === currentSpace ? 'page' : undefined}
                    className='flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[14px] text-neutral-700 hover:bg-black/[0.04] aria-[current=page]:bg-black/[0.06] aria-[current=page]:text-neutral-900'
                  >
                    <SquaresFour size={15} className='shrink-0 text-neutral-500' />
                    <span className='min-w-0 flex-1 truncate'>{space.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {threads.length === 0 && (
          <p className='px-3 py-6 text-[13px] text-neutral-500'>{t('Your tasks appear here.')}</p>
        )}
        {ORDER.filter((group) => groups.has(group)).map((group) => (
          <section key={group} className='mt-3'>
            <h2 className='px-3 pb-1 text-[12px] font-medium text-neutral-500'>{t(group)}</h2>
            <ul>
              {groups.get(group)!.map((thread) => (
                <li key={thread.id}>
                  <button
                    type='button'
                    onClick={() => onOpen(thread.id)}
                    aria-current={thread.id === current ? 'page' : undefined}
                    className='flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[14px] text-neutral-700 hover:bg-black/[0.04] aria-[current=page]:bg-black/[0.06] aria-[current=page]:text-neutral-900'
                  >
                    <span className='min-w-0 flex-1 truncate'>
                      <TranslatedText text={thread.title} />
                    </span>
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
          </section>
        ))}
      </div>
      <StatusCard me={me} threads={threads} team={team} onTeam={onTeam} />
    </nav>
  )
}
