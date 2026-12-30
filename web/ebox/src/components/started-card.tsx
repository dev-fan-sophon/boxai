import { CaretRight, Kanban, Target } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { TranslatedText } from './translatable'

/** Projects and tasks Ebox started from one sentence. */
export type Started = {
  space_id: string
  space_name: string
  projects: { id: string; title: string; target: number | null }[]
  tasks: { thread_id: string; number: number; title: string; draft: boolean }[]
}

/** Moves within the app, as following a notification does. */
const go = (path: string) => {
  window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/** What was started, each opening in its place on the desk. */
export function StartedCard({ started }: { started: Started }) {
  const { t } = useTranslation()
  const rows = [
    ...started.projects.map((project) => ({ key: project.id, icon: Target, title: project.title, note: project.target ? t('Target {{count}}', { count: project.target }) : '', path: `/ebox/s/${started.space_id}?project=${project.id}` })),
    ...started.tasks.map((task) => ({ key: task.thread_id, icon: Kanban, title: task.title, note: task.draft ? t('Draft') : `#${task.number}`, path: `/ebox/t/${task.thread_id}` })),
  ]
  if (rows.length === 0) return null
  return (
    <div className='mt-2'>
      <p className='mb-1.5 text-[12px] text-neutral-500'><TranslatedText text={started.space_name} /></p>
      <ul className='grid gap-1 sm:grid-cols-2'>
        {rows.map((row, index) => (
          <li key={row.key} className='box-reveal min-w-0' style={{ ['--i' as string]: index }}>
            <button type='button' onClick={() => go(row.path)} className='t-hover flex min-h-11 w-full items-center gap-2.5 rounded-xl bg-ink/[0.03] px-2.5 py-2 text-left hover:bg-ink/[0.06]'>
              <span className='flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#0a7cff]/10 text-[#0a7cff]'>
                <row.icon size={15} weight='duotone' />
              </span>
              <span className='min-w-0 flex-1 truncate text-[14px] font-medium text-neutral-900'><TranslatedText text={row.title} /></span>
              {row.note && <span className='shrink-0 text-[12px] text-neutral-500 tabular-nums'>{row.note}</span>}
              <CaretRight size={12} className='shrink-0 text-neutral-400' />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
