import { Check, CloudSlash, Minus, Plus } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError } from '../api'
import { productionApi } from '../api-production'
import type { LineWork, ProductionView, ShopReason, ShopReport } from '../api-production'
import { formatAmount } from '../format'
import { message } from './box'
import { Button } from './button'
import { Segmented } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { TranslatedText } from './translatable'

/**
 * What a line made today, on a phone beside the machine: one press when the
 * target is met, otherwise how many and why. Without a network the report
 * stays on the phone and is sent once there is one.
 */

const REASONS: { id: ShopReason; label: string }[] = [
  { id: 'material', label: 'Parts missing' },
  { id: 'machine', label: 'Machine down' },
  { id: 'people', label: 'Short of people' },
  { id: 'defects', label: 'Defects' },
]
const SEND_AGAIN_MS = 20_000

function kept(key: string): ShopReport[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(list) ? (list as ShopReport[]) : []
  } catch {
    return []
  }
}

/** Reports made on this phone and not yet with the server. One the server refuses is dropped, and the person is told. */
function useReports(spaceId: string, meId: number, onView: (view: ProductionView) => void) {
  const { t } = useTranslation()
  const key = `ebox-shop:${meId}:${spaceId}`
  const [waiting, setWaiting] = useState(() => kept(key))
  const send = useCallback(async () => {
    for (const report of kept(key)) {
      try {
        onView(await productionApi.report(spaceId, report))
      } catch (error) {
        // No network, or the server is restarting: keep it and try later.
        if (!(error instanceof ApiError) || error.status >= 500 || error.status === 429 || error.status === 401) return
        toast.error(t(message(error)))
      }
      localStorage.setItem(key, JSON.stringify(kept(key).filter((item) => item.id !== report.id)))
      setWaiting(kept(key))
    }
  }, [key, onView, spaceId, t])
  useEffect(() => {
    const again = () => void send()
    again()
    window.addEventListener('online', again)
    const timer = setInterval(again, SEND_AGAIN_MS)
    return () => {
      window.removeEventListener('online', again)
      clearInterval(timer)
    }
  }, [send])
  const add = (report: ShopReport) => {
    const same = (item: ShopReport) => item.line === report.line && item.order_id === report.order_id && item.date === report.date
    const list = [...kept(key).filter((item) => !same(item)), report]
    localStorage.setItem(key, JSON.stringify(list))
    setWaiting(list)
    void send()
  }
  return { waiting, add }
}

export function ShopReports(props: { spaceId: string; meId: number; view: ProductionView; onView: (view: ProductionView) => void }) {
  const { t } = useTranslation()
  const { today } = props.view
  const { waiting, add } = useReports(props.spaceId, props.meId, props.onView)
  const lineKey = `ebox-line:${props.spaceId}`
  const lines = [...new Set(today.work.map((work) => work.line))]
  const [picked, setPicked] = useState(() => localStorage.getItem(lineKey) ?? '')
  const line = lines.includes(picked) ? picked : lines[0]
  if (!line) return <p className='py-8 text-center text-[15px] text-neutral-500'>{t('No work was sent to the lines for today.')}</p>
  return (
    <div className='mx-auto grid w-full max-w-md grid-cols-[minmax(0,1fr)] gap-6'>
      {lines.length > 1 && (
        <Segmented
          label={t('Line')}
          value={line}
          className='w-full overflow-x-auto [&>button]:min-h-11'
          onChange={(value) => {
            localStorage.setItem(lineKey, value)
            setPicked(value)
          }}
          options={lines.map((value) => ({ value, label: t('Production line {{line}}', { line: value }) }))}
        />
      )}
      {today.work
        .filter((work) => work.line === line)
        .map((work) => {
          const own = waiting.find((item) => item.line === work.line && item.order_id === work.order_id && item.date === work.date)
          return <OneReport key={`${work.line}:${work.order_id}`} work={work} report={own ?? work.report} waiting={own !== undefined} onSend={(qty, reason) => add({ id: crypto.randomUUID(), line: work.line, order_id: work.order_id, date: work.date, qty, reason, made_at: Date.now() })} />
        })}
    </div>
  )
}

function OneReport(props: { work: LineWork; report: ShopReport | null; waiting: boolean; onSend: (qty: number, reason: ShopReason | null) => void }) {
  const { t } = useTranslation()
  const { work, report } = props
  const step = work.qty >= 500 ? 50 : work.qty >= 100 ? 10 : 1
  const [mode, setMode] = useState<'ask' | 'less'>('ask')
  const [again, setAgain] = useState(false)
  const [qty, setQty] = useState(Math.max(0, work.qty - step))
  const [reason, setReason] = useState<ShopReason | null>(null)
  const send = (made: number, why: ShopReason | null) => {
    props.onSend(made, why)
    setMode('ask')
    setAgain(false)
  }
  const change = (value: number) => setQty(Math.max(0, Math.min(work.qty * 3, Math.round(value) || 0)))
  return (
    <section className='grid gap-4' aria-label={work.name}>
      <h2 className='text-[17px] leading-snug font-semibold text-neutral-950'>
        <TranslatedText text={work.name} /> <span className='font-normal text-neutral-500'>· <TranslatedText text={work.customer} /></span>
      </h2>
      {report && !again ? (
        <div className='grid gap-3' role='status'>
          <p className='flex items-end gap-3'>
            <span className='text-[52px] leading-none font-semibold tracking-[-0.03em] text-neutral-950 tabular-nums'>{formatAmount(report.qty)}</span>
            <span className='pb-1 text-[15px] text-neutral-500 tabular-nums'>/ {formatAmount(work.qty)}</span>
          </p>
          <p className={`flex items-center gap-2 text-[15px] ${props.waiting ? 'text-amber-700' : 'text-emerald-700'}`}>
            {props.waiting ? <CloudSlash size={20} /> : <Check size={20} weight='bold' />}
            {props.waiting ? t('Kept on this phone. It is sent once there is a network.') : t('Sent. Thank you!')}
          </p>
          <Button
            className='min-h-14 text-[16px]'
            onClick={() => {
              setQty(report.qty)
              setReason(report.reason)
              setMode('less')
              setAgain(true)
            }}
          >
            {t('Correct it')}
          </Button>
        </div>
      ) : mode === 'ask' ? (
        <>
          <div>
            <p className='text-[15px] text-neutral-500'>{t('To make today')}</p>
            <p className='mt-1 text-[60px] leading-none font-semibold tracking-[-0.03em] text-neutral-950 tabular-nums'>{formatAmount(work.qty)}</p>
          </div>
          <Button variant='primary' className='min-h-14 text-[17px]' onClick={() => send(work.qty, null)}>
            {t('All {{amount}} done', { amount: formatAmount(work.qty) })}
          </Button>
          <Button className='min-h-14 text-[17px]' onClick={() => setMode('less')}>
            {t('Not all')}
          </Button>
        </>
      ) : (
        <>
          <div className='grid grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center'>
            <Button aria-label={t('Fewer')} className='size-14 px-0' onClick={() => change(qty - step)}>
              <Minus size={22} />
            </Button>
            <input
              inputMode='numeric'
              aria-label={t('How many were made?')}
              value={qty}
              onChange={(event) => change(Number(event.target.value.replace(/\D/g, '')))}
              onFocus={(event) => event.target.select()}
              className='w-full min-w-0 bg-transparent text-center !text-[48px] leading-none font-semibold tracking-[-0.03em] text-neutral-950 tabular-nums outline-none'
            />
            <Button aria-label={t('More')} className='size-14 px-0' onClick={() => change(qty + step)}>
              <Plus size={22} />
            </Button>
          </div>
          {qty < work.qty && (
            <div className='grid grid-cols-2 gap-2' role='group' aria-label={t('What held it up?')}>
              {REASONS.map((item) => (
                <button
                  key={item.id}
                  type='button'
                  aria-pressed={reason === item.id}
                  onClick={() => setReason(item.id)}
                  className={`t-press min-h-14 rounded-xl px-2 text-[15px] font-medium ${reason === item.id ? 'bg-[#0a7cff] text-white' : 'border border-ink/[0.1] bg-surface text-neutral-800'}`}
                >
                  {t(item.label)}
                </button>
              ))}
            </div>
          )}
          <Button variant='primary' className='min-h-14 text-[17px]' disabled={qty < work.qty && !reason} onClick={() => send(qty, qty < work.qty ? reason : null)}>
            {t('Send')}
          </Button>
        </>
      )}
    </section>
  )
}
