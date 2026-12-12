import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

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
  const [original, setOriginal] = useState(false)
  return (
    <>
      {children(original ? text : translated.text)}
      {translated.translated && (
        <button
          type='button'
          onClick={() => setOriginal((value) => !value)}
          className={`px-1 text-[11px] text-neutral-400 hover:text-neutral-700 ${className}`}
        >
          {original ? t('Show translation') : `${t('Machine translated')} · ${t('Show original')}`}
        </button>
      )}
      {translated.pending && <span className={`px-1 text-[11px] text-neutral-400 ${className}`}>{t('Translating…')}</span>}
      {translated.failed && (
        <button type='button' onClick={translated.retry} className={`px-1 text-[11px] text-amber-600 hover:text-amber-800 ${className}`}>
          {t('Could not translate. Retry')}
        </button>
      )}
    </>
  )
}

/** Inline text in the reader's language, for dense lists where a note under each line would crowd them. */
export function TranslatedText({ text }: { text: string }) {
  return <>{useTranslated(text).text}</>
}
