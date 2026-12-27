import { ChatCircle, MagnifyingGlass, SquaresFour, X } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../api'
import type { FoundThread, Space } from '../api'
import i18n from '../i18n'
import { formatTime } from '../format'
import { useTranslatedMap } from '../translation'
import { agreed } from './box'
import { TEMPLATE_LOOKS } from './space'
import { TranslatedText } from './translatable'

/** Where a conversation belongs, at a glance: its desk's own tile, or a plain bubble for a private one. */
export function ThreadTile(props: { space: { id: string; name: string } | null | undefined; spaces: Space[] }) {
  const template = props.spaces.find((space) => space.id === props.space?.id)?.template
  const look = !props.space ? { icon: ChatCircle, tone: 'text-neutral-400' } : (template && TEMPLATE_LOOKS[template]) || { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }
  return (
    <span className={`flex size-6 shrink-0 items-center justify-center rounded-lg ${look.tone}`}>
      <look.icon size={14} />
    </span>
  )
}

/** The words searched for, picked out in the text around them; accents in the text do not matter. */
function Marked(props: { text: string; query: string }) {
  const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
  const letters = Array.from(props.text.normalize('NFC'))
  const folded = letters.map(plain)
  const wanted = plain(props.query.trim())
  for (let start = 0; start < letters.length; start += 1) {
    let read = ''
    for (let end = start; end < letters.length && read.length < wanted.length; end += 1) {
      read += folded[end]
      if (read === wanted) {
        return (
          <>
            {letters.slice(0, start).join('')}
            <mark className='rounded-sm bg-[#0a7cff]/15 text-neutral-900'>{letters.slice(start, end + 1).join('')}</mark>
            {letters.slice(end + 1).join('')}
          </>
        )
      }
    }
  }
  return <>{props.text}</>
}

/** The search box above the sidebar's lists; what it finds takes their place until it is cleared. */
export function ThreadSearch(props: { spaces: Space[]; current: string | null; onOpen: (id: string) => void; children: ReactNode }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; list: FoundThread[] } | 'failed' | null>(null)
  const wanted = query.trim()
  useEffect(() => {
    if (!wanted) return setFound(null)
    let current = true
    const timer = setTimeout(() => {
      api.search(wanted).then(
        (list) => current && setFound({ query: wanted, list }),
        () => current && setFound('failed')
      )
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [wanted])
  const list = found && found !== 'failed' ? found.list : []
  const tr = useTranslatedMap(list.flatMap((item) => (item.stage_label && !i18n.exists(item.stage_label) && agreed(item, item.stage_label) === undefined ? [item.stage_label] : [])))
  return (
    <>
      <label className='mx-2 mb-2 flex h-9 items-center gap-2 rounded-xl bg-ink/[0.05] px-2.5 text-neutral-500 focus-within:ring-2 focus-within:ring-[#0a7cff]/40'>
        <MagnifyingGlass size={15} className='shrink-0' />
        <input
          type='text'
          role='searchbox'
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('')
            // Enter also ends a Chinese or Vietnamese composition; that one only writes the word.
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && list[0]) props.onOpen(list[0].id)
          }}
          placeholder={t('Search conversations')}
          aria-label={t('Search conversations')}
          className='min-w-0 flex-1 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-500'
        />
        {query && (
          <button type='button' aria-label={t('Clear')} onClick={() => setQuery('')} className='t-press t-press--icon -mr-1 rounded-full p-1 hover:bg-ink/[0.06] hover:text-neutral-900'>
            <X size={13} weight='bold' />
          </button>
        )}
      </label>
      {!wanted ? (
        props.children
      ) : (
        <div className='min-h-0 flex-1 overflow-y-auto px-2 pb-4' aria-live='polite'>
          {found === 'failed' ? (
            <p className='px-3 py-6 text-[13px] text-rose-600'>{t('Could not search. Try again.')}</p>
          ) : (
            found &&
            list.length === 0 && (
              <div className='grid justify-items-center gap-2 px-3 py-10 text-center text-[13px] text-neutral-500'>
                <MagnifyingGlass size={24} weight='duotone' className='text-neutral-400' />
                {t('Nothing found. Try a word that was said, a file name, or a number.')}
              </div>
            )
          )}
          <ul>
            {list.map((item) => (
              <li key={item.id}>
                <button
                  type='button'
                  onClick={() => props.onOpen(item.id)}
                  aria-current={item.id === props.current ? 'page' : undefined}
                  className='t-hover flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-ink/[0.04] aria-[current=page]:bg-ink/[0.06]'
                >
                  <ThreadTile space={item.space} spaces={props.spaces} />
                  <span className='min-w-0 flex-1'>
                    <span className='block truncate text-[14px] text-neutral-900'>
                      <TranslatedText text={item.title} />
                    </span>
                    {item.snippet && (
                      <span className='line-clamp-2 text-[12px] leading-snug text-neutral-500 [overflow-wrap:anywhere]'>
                        <Marked text={item.snippet} query={wanted} />
                      </span>
                    )}
                    <span className='block truncate text-[12px] text-neutral-500 tabular-nums'>
                      {[item.number !== null && `#${item.number}`, item.stage_label && (agreed(item, item.stage_label) ?? (i18n.exists(item.stage_label) ? t(item.stage_label) : tr(item.stage_label))), formatTime(item.updated_at)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
