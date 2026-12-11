import { CircleNotch, NotePencil, WarningCircle } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import type { Thread } from '../api'
import { GlassButton } from './liquid-glass/glass-button'

function groupOf(thread: Thread, now: number): string {
  if (thread.status === 'running') return 'Running'
  const day = 24 * 60 * 60 * 1000
  if (now - thread.updated_at < day) return 'Today'
  if (now - thread.updated_at < 7 * day) return 'This week'
  return 'Earlier'
}

const ORDER = ['Running', 'Today', 'This week', 'Earlier']

/** Threads grouped by what needs attention: running work first, then by recency. */
export function Sidebar({
  threads,
  current,
  onOpen,
  onNew,
}: {
  threads: Thread[]
  current: string | null
  onOpen: (id: string) => void
  onNew: () => void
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
          <img src='/agent/logo.png' alt='' className='size-6 rounded-md' />
          BoxAI Agent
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
                    <span className='min-w-0 flex-1 truncate'>{thread.title}</span>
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
    </nav>
  )
}
