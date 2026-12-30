import { ArrowSquareOut, FileDashed, FilePdf } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { fileUrlTo } from '../api'
import type { Preview } from '../api'
import { Markdown } from './markdown'

/** Phones, and browsers without a PDF reader of their own, show at most the first page inside a page. */
const readsPdf = () => navigator.pdfViewerEnabled !== false && !window.matchMedia('(pointer: coarse)').matches

const column = (index: number): string => (index < 26 ? '' : column(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26))
const isNumber = (cell: string) => /^[-(]?[\d.,\s]+%?\)?$/.test(cell)

function SheetTable(props: { rows: string[][] }) {
  const width = props.rows[0]?.length ?? 0
  const edge = 'sticky z-[1] bg-neutral-100 text-center font-normal text-neutral-500 tabular-nums'
  return (
    <table className='border-separate border-spacing-0 text-[13px] text-neutral-900'>
      <thead>
        <tr>
          <th className={`${edge} top-0 left-0 z-[2] min-w-9 border-r border-b border-ink/[0.08]`} aria-hidden />
          {Array.from({ length: width }, (_, index) => (
            <th key={index} className={`${edge} top-0 border-r border-b border-ink/[0.08] px-2 py-1 text-[11px]`}>
              {column(index)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row, at) => (
          <tr key={at}>
            <th className={`${edge} left-0 border-r border-b border-ink/[0.08] px-2 text-[11px]`}>{at + 1}</th>
            {row.map((cell, index) => (
              <td key={index} className={`max-w-72 truncate border-r border-b border-ink/[0.06] px-2.5 py-1.5 ${isNumber(cell) ? 'text-right tabular-nums' : ''}`} title={cell.length > 24 ? cell : undefined}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** A file as it is, in the page: a picture, a PDF, a workbook's sheets, or a document's words and tables. */
export function FilePreview(props: { name: string; url: string; preview: Preview | 'failed' | null }) {
  const { t } = useTranslation()
  const { preview, url } = props
  const [sheet, setSheet] = useState(0)
  const frame = 'overflow-hidden rounded-2xl border border-ink/[0.08] bg-surface'
  const tall = 'max-h-[60dvh] lg:max-h-[calc(100dvh-7.5rem)]'
  if (preview === null) return <div className={`${frame} skeleton h-[50dvh]`} aria-busy aria-label={t('Loading…')} />
  if (preview === 'failed' || preview.kind === 'none') {
    return (
      <div className={`${frame} grid h-56 place-content-center justify-items-center gap-2 px-6 text-center text-[13px] text-neutral-500`}>
        <FileDashed size={32} weight='duotone' />
        {preview === 'failed' ? t('This file could not be shown. Download it to open it.') : t('This kind of file opens after you download it.')}
      </div>
    )
  }
  if (preview.kind === 'image') {
    return (
      <a href={url} target='_blank' rel='noopener noreferrer' className={`${frame} grid place-items-center bg-ink/[0.03]`}>
        <img src={url} alt={props.name} className={`w-auto object-contain ${tall}`} />
      </a>
    )
  }
  if (preview.kind === 'pdf') {
    const shown = fileUrlTo('show', url)
    if (readsPdf()) return <iframe src={shown} title={props.name} className={`${frame} h-[60dvh] w-full lg:h-[calc(100dvh-7.5rem)]`} />
    return (
      <a href={shown} target='_blank' rel='noopener noreferrer' className={`${frame} t-press grid h-44 place-content-center justify-items-center gap-3`}>
        <FilePdf size={40} weight='duotone' className='text-rose-600' />
        <span className='inline-flex items-center gap-1.5 text-[14px] font-medium text-[#0a7cff]'>
          {t('Open the PDF')}
          <ArrowSquareOut size={14} />
        </span>
      </a>
    )
  }
  const more = (preview.kind === 'sheets' ? preview.sheets[sheet]?.more : preview.more) && <p className='border-t border-ink/[0.06] px-4 py-2 text-[12px] text-neutral-500'>{t('Only the beginning is shown. Download it for the rest.')}</p>
  if (preview.kind === 'sheets') {
    const rows = preview.sheets[sheet]?.rows ?? []
    return (
      <div className={frame}>
        {preview.sheets.length > 1 && (
          <div role='tablist' aria-label={t('Sheets')} className='flex gap-1 overflow-x-auto border-b border-ink/[0.06] p-1.5'>
            {preview.sheets.map((item, index) => (
              <button key={index} type='button' role='tab' aria-selected={index === sheet} onClick={() => setSheet(index)} className={`t-press shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium ${index === sheet ? 'bg-emerald-100 text-emerald-800' : 'text-neutral-600 hover:bg-ink/[0.05]'}`}>
                {item.name}
              </button>
            ))}
          </div>
        )}
        <div key={sheet} className={`overflow-auto ${tall}`}>{rows.length > 0 ? <SheetTable rows={rows} /> : <p className='px-4 py-10 text-center text-[13px] text-neutral-500'>{t('This sheet is empty.')}</p>}</div>
        {more}
      </div>
    )
  }
  return (
    <div className={frame}>
      <div className={`overflow-auto px-5 py-6 md:px-9 md:py-8 ${tall}`}>
        {preview.kind === 'text' ? (
          preview.markdown ? <Markdown text={preview.text} /> : <pre className='text-[13px] leading-relaxed whitespace-pre-wrap text-neutral-900 [overflow-wrap:anywhere]'>{preview.text}</pre>
        ) : (
          <div className='grid grid-cols-[minmax(0,1fr)] gap-3 text-[14px] leading-relaxed text-neutral-900 [overflow-wrap:anywhere]'>
            {preview.blocks.map((block, index) =>
              block.type === 'table' ? (
                <div key={index} className='overflow-x-auto'>
                  <table className='w-full border-collapse text-[13px]'>
                    <tbody>
                      {block.rows.map((row, at) => (
                        <tr key={at}>
                          {row.map((cell, cellAt) => (
                            <td key={cellAt} className='min-w-16 border border-ink/[0.12] px-2.5 py-1.5 align-top whitespace-pre-wrap'>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : block.type === 'heading' ? (
                <h4 key={index} className='pt-2 text-[16px] font-semibold text-neutral-950'>
                  {block.text}
                </h4>
              ) : (
                <p key={index} className='whitespace-pre-wrap'>
                  {block.text}
                </p>
              )
            )}
          </div>
        )}
      </div>
      {more}
    </div>
  )
}

/** A file's preview, fetched when the file changes. */
export function usePreview(key: string, load: () => Promise<Preview>): Preview | 'failed' | null {
  const [state, setState] = useState<{ key: string; preview: Preview | 'failed' } | null>(null)
  useEffect(() => {
    let current = true
    const put = (preview: Preview | 'failed') => current && setState({ key, preview })
    load().then(put, () => put('failed'))
    return () => {
      current = false
    }
    // `load` is made anew on every render; `key` says which file it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state?.key === key ? state.preview : null
}
