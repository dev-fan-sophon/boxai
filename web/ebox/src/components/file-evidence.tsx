import { ArrowRight, CaretRight, CheckCircle, FileText, WarningCircle } from '@phosphor-icons/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { spaceApi } from '../api'
import type { SourceContext, SpaceFile } from '../api'
import { openFile } from '../open-file'
import { TranslatedText } from './translatable'

export function SourceLink({ spaceId, fileId, target }: { spaceId: string; fileId: string; target: string | number }) {
  const { t } = useTranslation()
  const [context, setContext] = useState<SourceContext | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function show() {
    if (context) return setContext(null)
    setBusy(true)
    setFailed(false)
    try {
      setContext(await spaceApi.source(spaceId, fileId, target))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='col-span-full min-w-0 text-xs'>
      <button type='button' disabled={busy} aria-expanded={!!context} className='inline-flex items-center gap-1 py-1 text-sky-700 hover:underline disabled:opacity-50' onClick={() => void show()}>
        <FileText />{typeof target === 'number' ? t('Show context') : t('View source')}
      </button>
      {failed && <button type='button' className='block text-left break-all underline' onClick={() => openFile({ space: spaceId, file: fileId })}>{t('Source unavailable')} · {t('Open the file')}</button>}
      {context && <div className='rounded-lg bg-surface p-2 leading-relaxed wrap-anywhere text-neutral-600 ring-1 ring-ink/10'>
        <button type='button' onClick={() => openFile({ space: spaceId, file: fileId })} className='mb-1 block text-left font-medium text-sky-700 hover:underline'>{context.path} · v{context.version} · {t('Line {{line}}', { line: context.line })}</button>
        <p className='whitespace-pre-wrap'>{context.before}<mark className='rounded-sm bg-amber-100 text-amber-900'>{context.quote}</mark>{context.after}</p>
      </div>}
    </div>
  )
}

type Check = NonNullable<NonNullable<SpaceFile['facts']>['checks']>[number]

/**
 * What Ebox concluded from reading the file: the points to check in one list, one next step,
 * and the passages it read them from, which open on demand.
 */
export function FileEvidencePanel({ spaceId, file }: { spaceId: string; file: SpaceFile }) {
  const { t } = useTranslation()
  const { checks = [], evidence = [], issues = [], coverage } = file.facts ?? {}
  const review = checks.filter((check) => check.status === 'review')
  const suggestion = checks.find((check) => check.status === 'proposed' && check.thread_id)
  const draft = checks.find((check) => check.status === 'proposed' && check.record_id)
  const lines = [...new Map(evidence.map((item) => [item.offset, item])).values()]
  const count = issues.length + review.length
  const partial = coverage && coverage.read < coverage.total ? Math.floor((100 * coverage.read) / coverage.total) : null
  const wording = (check: Check) => {
    if (check.message) return <TranslatedText text={check.message} />
    if (check.kind === 'amount') return t('Total differs from task #{{number}}', { number: check.number })
    if (check.kind === 'supplier') return t('Supplier differs from task #{{number}}', { number: check.number })
    if (check.kind === 'duplicate') return t('May repeat task #{{number}}', { number: check.number })
    if (check.kind === 'record') return t('No record made: its identifier is missing')
    return t('No single task matches this file')
  }
  return (
    <>
      {(count > 0 || suggestion || draft || checks.length > 0) && (
        <section className={`grid gap-2.5 rounded-2xl p-3.5 text-[13px] ${count > 0 ? 'bg-rose-50' : 'bg-emerald-50'}`}>
          <p className={`flex items-center gap-1.5 font-semibold ${count > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            {count > 0 ? <WarningCircle size={16} weight='fill' /> : <CheckCircle size={16} weight='fill' />}
            {count > 0 ? t('Ebox found {{count}} things to check', { count }) : t('Ebox found nothing to flag')}
          </p>
          {count > 0 && (
            <ul className='grid gap-1.5 leading-relaxed text-rose-900'>
              {issues.map((issue, index) => (
                <li key={`issue-${index}`} className='flex gap-2'>
                  <span className='mt-[7px] size-1.5 shrink-0 rounded-full bg-rose-400' />
                  <span className='min-w-0 wrap-anywhere'><TranslatedText text={issue} /></span>
                </li>
              ))}
              {review.map((check, index) => (
                <li key={`check-${index}`} className='flex gap-2'>
                  <span className='mt-[7px] size-1.5 shrink-0 rounded-full bg-rose-400' />
                  {check.evidence || check.reference ? (
                    <details className='group min-w-0 flex-1'>
                      <summary className='flex cursor-pointer list-none items-start gap-1 wrap-anywhere [&::-webkit-details-marker]:hidden'>
                        <span className='min-w-0 flex-1'>{wording(check)}</span>
                        <CaretRight size={12} className='mt-1 shrink-0 text-rose-400 transition-transform duration-(--motion-collapse) ease-out group-open:rotate-90' />
                      </summary>
                      <div className='mt-1.5 grid gap-1.5 text-[12px] text-neutral-600'>
                        {check.evidence && <blockquote className='border-l-2 border-rose-300 pl-2 wrap-anywhere'>{t('Line {{line}}', { line: check.evidence.line })} · {check.evidence.quote}</blockquote>}
                        {check.reference && (
                          <blockquote className='border-l-2 border-amber-400 pl-2 wrap-anywhere'>
                            <button type='button' className='block text-left font-medium text-amber-700 hover:underline' onClick={() => openFile({ space: check.reference!.space_id ?? spaceId, file: check.reference!.file_id })}>
                              {check.reference.path} · v{check.reference.version} · {t('Line {{line}}', { line: check.reference.line })}
                            </button>
                            {check.reference.quote}
                          </blockquote>
                        )}
                      </div>
                    </details>
                  ) : (
                    <span className='min-w-0 wrap-anywhere'>{wording(check)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {suggestion ? (
            <a
              href={`/ebox/t/${suggestion.thread_id}`}
              className='inline-flex w-fit items-center gap-1.5 rounded-full bg-[#0a7cff] px-3.5 py-1.5 text-[13px] font-medium text-white t-press [@media(hover:hover)]:hover:bg-[#0a6be0]'
            >
              {t('Review Ebox’s suggestion on #{{number}}', { number: suggestion.number })}
              <ArrowRight size={14} weight='bold' />
            </a>
          ) : (
            draft && <p className='text-neutral-700'>{t('Record #{{number}} is drafted for you to confirm.', { number: draft.number })}</p>
          )}
        </section>
      )}
      {(lines.length > 0 || partial !== null) && (
        <details className='rounded-2xl border border-ink/10 px-3 py-2.5 text-[13px]'>
          <summary className='cursor-pointer font-medium text-neutral-800'>
            {t('Source evidence')} · {lines.length}
            {partial !== null && <span className='ml-2 text-amber-700'>{t('Read {{percent}}%', { percent: partial })}</span>}
          </summary>
          <ol className='mt-2 divide-y divide-ink/[0.08]'>
            {lines.map((item) => (
              <li key={item.offset} className='py-2 wrap-anywhere'>
                <span className='text-xs text-neutral-500 tabular-nums'>{t('Line {{line}}', { line: item.line })}</span>
                <p className='my-1 text-neutral-900'>{item.quote}</p>
                <SourceLink spaceId={spaceId} fileId={file.id} target={item.offset} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  )
}
