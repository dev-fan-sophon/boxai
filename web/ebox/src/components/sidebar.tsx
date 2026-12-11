import { CircleNotch, Plus, NotePencil, SquaresFour, UsersThree, WarningCircle } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { disablePush, enablePush, pushState } from '../push'
import type { PushState } from '../push'
import { LANGUAGES } from '../api'
import type { Language } from '../api'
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
    <div className='border-t border-black/[0.06] px-4 py-3'>
      {state === 'needs-install' ? (
        <p className='text-[12px] leading-snug text-neutral-500'>
          {t('To get notifications on iPhone, tap Share, then Add to Home Screen, and open Ebox from there.')}
        </p>
      ) : (
        <>
          <Switch
            size='sm'
            checked={state === 'on'}
            disabled={busy || state === 'denied'}
            onChange={(on) => void change(on)}
            label={t('Notifications')}
          />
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
    <div className='border-t border-black/[0.06] px-4 py-3'>
      <label className='flex items-center justify-between gap-2 text-[13px] text-neutral-700'>
        {t('Language')}
        <select
          value={lang}
          onChange={(event) => void save(event.target.value as Language, on)}
          className='rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
        >
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {NATIVE[code]}
            </option>
          ))}
        </select>
      </label>
      <div className='mt-2'>
        <Switch size='sm' checked={on} onChange={(next) => void save(lang, next)} label={t('Translate teammates’ messages')} />
      </div>
      <p className='mt-1 text-[12px] leading-snug text-neutral-500'>{t('Messages, answers, and the Box show in your language. The original is what counts.')}</p>
    </div>
  )
}

/** Threads grouped by what needs attention: running work first, then by recency. */
export function Sidebar({
  threads,
  current,
  team,
  teamName,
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
  current: string | null
  team: boolean
  teamName: string | null
  onOpen: (id: string) => void
  onNew: () => void
  onTeam: () => void
}) {
  const { t } = useTranslation()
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
      <div className='pb-[env(safe-area-inset-bottom)]'>
        <div className='border-t border-black/[0.06] px-2 py-2'>
          <button
            type='button'
            onClick={onTeam}
            aria-current={team ? 'page' : undefined}
            className='flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[14px] text-neutral-700 hover:bg-black/[0.04] aria-[current=page]:bg-black/[0.06] aria-[current=page]:text-neutral-900'
          >
            <UsersThree size={16} className='shrink-0' />
            <span className='min-w-0 flex-1 truncate'>{teamName ?? t('Team')}</span>
          </button>
        </div>
        <LanguageSettings />
        <Notifications />
      </div>
    </nav>
  )
}
