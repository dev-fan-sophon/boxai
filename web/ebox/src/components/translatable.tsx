import { Warning } from '@phosphor-icons/react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { RULEBOOK_NAME } from '../api-rules'
import { useFunding } from '../funding'
import { useTranslated } from '../translation'

/**
 * Shows `text` in the reader's language with a line under it to read it as
 * written; the original is what counts. `skip` keeps the reader's own words.
 */
export function Translatable({
  text,
  skip,
  className = '',
  children,
}: {
  text: string
  skip?: boolean
  className?: string
  children: (text: string) => ReactNode
}) {
  const { t } = useTranslation()
  const translated = useTranslated(text, skip)
  // While Ebox waits for balance, one notice says so; the text is asked for again when it is back.
  const waiting = useFunding().problem !== null
  const [originalText, setOriginalText] = useState<string | null>(null)
  const original = originalText === text
  return (
    <>
      {children(original ? text : translated.text)}
      {translated.translated && (
        <button
          type='button'
          aria-pressed={original}
          onClick={() => setOriginalText(original ? null : text)}
          className={`px-1 text-[11px] ${translated.check && !original ? 'text-amber-600 hover:text-amber-800' : 'text-neutral-400 hover:text-neutral-700'} ${className}`}
        >
          {translated.check && !original && <Warning weight='fill' className='mr-1 inline align-[-1px]' />}
          {original ? t('Show translation') : `${translated.check ? t('Check the figures') : t('Machine translated')} · ${t('Show original')}`}
        </button>
      )}
      {translated.pending && <span className={`px-1 text-[11px] text-neutral-400 ${className}`}>{t('Translating…')}</span>}
      {translated.failed && !waiting && (
        <button type='button' onClick={translated.retry} className={`px-1 text-[11px] text-amber-600 hover:text-amber-800 ${className}`}>
          {t('Could not translate. Retry')}
        </button>
      )}
    </>
  )
}

/** Inline text in the reader's language, for dense lists where a note under each line would crowd them. */
export function TranslatedText({ text }: { text: string }) {
  const { t } = useTranslation()
  const result = useTranslated(text, text === RULEBOOK_NAME)
  // Not a desk someone named: it has a fixed name in every language.
  if (text === RULEBOOK_NAME) return <>{t(RULEBOOK_NAME)}</>
  if (!result.translated) return <>{text}</>
  return (
    <span title={text}>
      {result.text}
      {result.check && <Warning weight='fill' aria-label={t('Check the figures')} className='ml-1 inline align-[-1px] text-amber-600' />}
    </span>
  )
}
