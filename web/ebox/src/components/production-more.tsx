import { ArrowRight, CheckCircle, CircleNotch, Printer, ShoppingCart, WarningCircle } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { productionApi } from '../api-production'
import type { LineWork, ProductionView, PurchaseRequest, RequestLine, SequenceTrial, ShopReason } from '../api-production'
import { formatAmount, formatDay } from '../format'
import { ease, MOTION } from '../motion'
import { useTranslatedMap } from '../translation'
import { message } from './box'
import { Button } from './button'
import { Check, DateField } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { Key } from './production'
import type { Act, Names } from './production'
import { systemName, SYSTEMS } from './systems'

/**
 * What stands behind the production desk's first screen: parts, the lines,
 * suppliers, and stoppages. On the page each is one figure with its picture;
 * the details open from it.
 */

const REASON_WORDS: Record<ShopReason, string> = { material: 'Parts missing', machine: 'Machine down', people: 'Short of people', defects: 'Defects' }
const REASON_TONES: Record<ShopReason, string> = { material: 'bg-rose-500', machine: 'bg-amber-500', people: 'bg-[#0a7cff]', defects: 'bg-violet-500' }
const HEADING = 'pr-8 text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'
const FIELD = 'h-10 w-full min-w-0 rounded-xl bg-ink/[0.05] px-3 text-[14px] text-neutral-900 tabular-nums outline-none focus:ring-2 focus:ring-[#0a7cff]/40'

export type MoreKind = 'parts' | 'today' | 'suppliers' | 'stops'

function Bar(props: { parts: { size: number; tone: string }[] }) {
  return (
    <span className='flex h-2 gap-0.5 overflow-hidden rounded-full bg-ink/[0.06]' aria-hidden>
      {props.parts
        .filter((part) => part.size > 0)
        .map((part) => (
          <motion.span key={part.tone} className={`h-full min-w-1 ${part.tone}`} initial={false} animate={{ flexGrow: part.size }} style={{ flexBasis: 0 }} transition={ease(MOTION.chart)} />
        ))}
    </span>
  )
}

/** The most a line is known to have made: its own report, or what the MES counted. */
const madeOf = (item: ProductionView['today']['work'][number]) => Math.max(item.report?.qty ?? 0, item.counted ?? 0)

export function Figures(props: { view: ProductionView; tr: Names; onOpen: (kind: MoreKind) => void }) {
  const { t } = useTranslation()
  const { view, tr } = props
  const { plan, today, risks, stops } = view
  const buying = plan?.materials.filter((item) => item.order > 0).length ?? 0
  const coming = (plan?.materials.length ?? 0) - buying
  const [target, made] = [today.work.reduce((sum, item) => sum + item.qty, 0), today.work.reduce((sum, item) => sum + Math.min(item.qty, madeOf(item)), 0)]
  const tiles: { kind: MoreKind; label: string; value: string; note: string; bad?: boolean; picture: ReactNode }[] = []
  if (plan && plan.materials.length > 0) {
    tiles.push({
      kind: 'parts',
      label: t('Parts to buy'),
      value: String(buying),
      bad: buying > 0,
      note: t('{{count}} on the way, {{enough}} have enough', { count: coming, enough: plan.enough }),
      picture: <Bar parts={[{ size: buying, tone: 'bg-rose-500' }, { size: coming, tone: 'bg-[#0a7cff]' }, { size: plan.enough, tone: 'bg-emerald-500' }]} />,
    })
  }
  if (target > 0) tiles.push({ kind: 'today', label: t('Made today'), value: `${Math.round((made / target) * 100)}%`, note: `${formatAmount(made)} / ${formatAmount(target)}`, picture: <Bar parts={[{ size: made, tone: 'bg-emerald-500' }, { size: target - made, tone: 'bg-transparent' }]} /> })
  if (risks.length > 0) tiles.push({ kind: 'suppliers', label: t('Suppliers often late'), value: String(risks.length), bad: true, note: tr(risks[0]!.supplier), picture: <Bar parts={[{ size: risks[0]!.late, tone: 'bg-amber-500' }, { size: risks[0]!.came - risks[0]!.late, tone: 'bg-emerald-500' }]} /> })
  if (stops.lost > 0) tiles.push({ kind: 'stops', label: t('Lost to stoppages'), value: formatAmount(stops.lost), note: t(REASON_WORDS[stops.reasons[0]!.reason]), picture: <Bar parts={stops.reasons.map((item) => ({ size: item.lost, tone: REASON_TONES[item.reason] }))} /> })
  if (tiles.length === 0) return null
  return (
    <ul className='grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]'>
      {tiles.map((tile) => (
        <li key={tile.kind}>
          <button type='button' onClick={() => props.onOpen(tile.kind)} className='t-press grid h-full w-full content-between gap-3 rounded-[20px] border border-ink/[0.06] bg-surface/70 p-4 text-left [@media(hover:hover)]:hover:border-[#0a7cff]'>
            <span className='text-[13px] text-neutral-500'>{tile.label}</span>
            <span className={`text-[24px] leading-none font-semibold tracking-[-0.02em] tabular-nums ${tile.bad ? 'text-rose-600' : 'text-neutral-950'}`}>{tile.value}</span>
            {tile.picture}
            <span className='truncate text-[12px] text-neutral-500 tabular-nums'>{tile.note}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/* ---- Parts, and asking to buy them ---- */

export function Parts(props: { spaceId: string; view: ProductionView; tr: Names; busy: boolean; act: Act }) {
  const { t } = useTranslation()
  const { view, tr, spaceId } = props
  const { materials, enough } = view.plan!
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState<Record<string, RequestLine> | null>(null)
  const short = materials.filter((item) => item.order > 0)
  const shown = all ? materials : materials.slice(0, 12)
  const erp = view.connection ? systemName({ system: view.connection.vendor, name: view.connection.name }, t) : ''
  const open = new Set(view.purchase.requests.filter((request) => request.state === 'done' || request.state === 'unknown' || request.state === 'sending').flatMap((request) => request.lines.map((line) => line.item)))
  const start = () => setAsking(Object.fromEntries(short.filter((item) => !open.has(item.item)).slice(0, 100).map((item) => [item.item, { item: item.item, qty: item.order, needed_on: item.needed_on && item.needed_on >= view.today.date ? item.needed_on : view.today.date }])))
  const lines = Object.values(asking ?? {})
  if (asking) {
    return (
      <div className='grid gap-5 px-5 pt-4 pb-6'>
        <header className='grid gap-1'>
          <h2 className={HEADING}>{t('What should {{system}} be asked for?', { system: erp })}</h2>
          <p className='text-[13px] text-neutral-500'>{t('It arrives there as a draft for your buyer. Nothing is ordered yet.')}</p>
        </header>
        <ul className='grid gap-3'>
          {short.map((item) => {
            const line = asking[item.item]
            const change = (next: Partial<RequestLine>) => setAsking({ ...asking, [item.item]: { ...line!, ...next } })
            return (
              <li key={item.item} className='grid gap-2 rounded-2xl bg-ink/[0.04] p-3.5'>
                <Check
                  checked={line !== undefined}
                  onChange={(on) => {
                    const { [item.item]: _gone, ...rest } = asking
                    setAsking(on ? { ...rest, [item.item]: { item: item.item, qty: item.order, needed_on: item.needed_on && item.needed_on >= view.today.date ? item.needed_on : view.today.date } } : rest)
                  }}
                >
                  <span className='font-medium text-neutral-900'>{tr(item.name)}</span>
                  {open.has(item.item) && <span className='text-amber-700'> {t('Already asked for')}</span>}
                </Check>
                {line && (
                  <div className='grid grid-cols-2 gap-2'>
                    <input inputMode='decimal' aria-label={t('Quantity')} value={line.qty || ''} onChange={(event) => change({ qty: Number(event.target.value.replace(/[^\d.]/g, '')) || 0 })} className={`${FIELD} !bg-surface`} />
                    <DateField label={t('Needed on')} value={line.needed_on} onChange={(needed_on) => needed_on && change({ needed_on })} className='h-10 !rounded-xl' />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <div className='flex gap-2 [&>button]:min-h-11'>
          <Button disabled={props.busy} onClick={() => setAsking(null)}>
            {t('Back')}
          </Button>
          <Button variant='primary' className='flex-1' disabled={props.busy || lines.length === 0 || lines.some((line) => line.qty <= 0)} onClick={() => void props.act(() => productionApi.purchase(spaceId, lines)).then((done) => done && setAsking(null))}>
            {props.busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : t('Send {{count}} parts to {{system}}', { count: lines.length, system: erp })}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <h2 className={HEADING}>{t('{{count}} parts to watch, {{enough}} have enough', { count: materials.length, enough })}</h2>
      {view.purchase.can && view.rights.plan && short.length > 0 && (
        <Button variant={short.every((item) => open.has(item.item)) ? 'secondary' : 'primary'} className='min-h-11' disabled={view.stale} onClick={start}>
          <ShoppingCart size={16} className='mr-1.5' />
          {t('Ask {{system}} to buy what is short', { system: erp })}
        </Button>
      )}
      {view.purchase.requests.length > 0 && (
        <ul className='grid gap-2'>
          {view.purchase.requests.slice(0, 5).map((request) => (
            <Request key={request.id} request={request} tr={tr} />
          ))}
        </ul>
      )}
      <ul className='grid gap-4'>
        {shown.map((item) => {
          const buy = item.order > 0
          const asked = buy && open.has(item.item)
          const substitute = item.substitutes.find((other) => other.free > 0)
          return (
            <li key={item.item} className='grid gap-1.5 text-[13px]'>
              <span className='flex items-baseline justify-between gap-3'>
                <span className='min-w-0 truncate text-[14px] font-medium text-neutral-900'>{tr(item.name)}</span>
                <span className={`shrink-0 tabular-nums ${asked ? 'text-amber-700' : buy ? 'font-medium text-rose-600' : 'text-neutral-500'}`}>
                  {asked ? t('Already asked for') : buy ? (item.needed_on ? t('Buy {{amount}}, needed {{date}}', { amount: formatAmount(item.order), date: formatDay(item.needed_on) }) : t('Buy {{amount}}', { amount: formatAmount(item.order) })) : t('{{amount}} on its way', { amount: formatAmount(item.coming) })}
                </span>
              </span>
              <Bar parts={[{ size: item.stock, tone: 'bg-emerald-500' }, { size: item.coming, tone: 'bg-[#0a7cff]' }, { size: item.short, tone: 'bg-rose-500' }]} />
              {buy && substitute && <span className='text-neutral-500'>{t('or use {{amount}} {{name}}', { amount: formatAmount(substitute.free), name: tr(substitute.name) })}</span>}
            </li>
          )
        })}
      </ul>
      <p className='flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-neutral-500'>
        <Key look='size-2.5 rounded-full bg-emerald-500'>{t('In stock')}</Key>
        <Key look='size-2.5 rounded-full bg-[#0a7cff]'>{t('On its way')}</Key>
        {materials.some((item) => item.short > 0) && <Key look='size-2.5 rounded-full bg-rose-500'>{t('To buy')}</Key>}
        {materials.length > shown.length && (
          <button type='button' onClick={() => setAll(true)} className='ml-auto min-h-9 text-[13px] font-medium text-[#0a6be0]'>
            {t('Show all')}
          </button>
        )}
      </p>
    </div>
  )
}

function Request(props: { request: PurchaseRequest; tr: Names }) {
  const { t } = useTranslation()
  const { request, tr } = props
  const system = t(SYSTEMS[request.vendor].label)
  const words = { sending: t('On its way to {{system}}', { system }), done: request.number ? t('In {{system}} as {{number}}', { system, number: request.number }) : t('In {{system}}', { system }), failed: t('{{system}} did not take it', { system }), unknown: t('Nobody knows yet whether {{system}} has it', { system }) }[request.state]
  return (
    <li className='flex items-start gap-2.5 rounded-xl bg-ink/[0.04] px-3.5 py-2.5 text-[13px]'>
      {request.state === 'done' ? <CheckCircle size={18} weight='fill' className='mt-0.5 shrink-0 text-emerald-600' /> : request.state === 'sending' ? <CircleNotch size={18} className='t-spinner mt-0.5 shrink-0 animate-spin text-neutral-400' /> : <WarningCircle size={18} weight='fill' className={`mt-0.5 shrink-0 ${request.state === 'failed' ? 'text-rose-500' : 'text-amber-500'}`} />}
      <span className='min-w-0'>
        <span className='block font-medium text-neutral-900'>{words}</span>
        <span className='block truncate text-neutral-500'>{request.lines.map((line) => `${tr(line.name)} ${formatAmount(line.qty)}`).join(', ')}</span>
        {request.state === 'failed' && request.error && <span className='block [overflow-wrap:anywhere] text-rose-700'>{t(request.error)}</span>}
      </span>
    </li>
  )
}

/* ---- The lines today ---- */

export function Today(props: { view: ProductionView; tr: Names; onReport?: () => void; onPrint?: () => void }) {
  const { t } = useTranslation()
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <h2 className={HEADING}>{t('Today on the lines')}</h2>
      <ul className='grid gap-4'>
        {props.view.today.work.map((item) => {
          const made = madeOf(item)
          const short = item.report !== null && made < item.qty
          return (
            <li key={`${item.line}:${item.order_id}`} className='grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3 text-[13px]'>
              <span className='grid size-9 place-items-center rounded-lg bg-ink/[0.05] text-[14px] font-semibold text-neutral-900'>{item.line.slice(0, 3)}</span>
              <span className='grid min-w-0 gap-1.5'>
                <span className='flex justify-between gap-3'>
                  <span className='truncate font-medium text-neutral-900'>{props.tr(item.name)}</span>
                  <span className={`shrink-0 tabular-nums ${short ? 'font-medium text-rose-600' : 'text-neutral-500'}`}>
                    {item.report || item.counted !== null ? formatAmount(made) : '–'} / {formatAmount(item.qty)}
                  </span>
                </span>
                <Bar parts={[{ size: Math.min(made, item.qty), tone: short ? 'bg-rose-500' : 'bg-emerald-500' }, { size: Math.max(0, item.qty - made), tone: 'bg-transparent' }]} />
                {(item.counted !== null || (short && item.report?.reason)) && (
                  <span className='text-neutral-500'>{[item.counted !== null ? t('The MES counted {{amount}}', { amount: formatAmount(item.counted) }) : '', short && item.report?.reason ? t(REASON_WORDS[item.report.reason]) : ''].filter(Boolean).join(' · ')}</span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      <div className='flex gap-2 [&>button]:min-h-11 [&>button]:flex-1'>
        {props.onReport && (
          <Button variant='primary' onClick={props.onReport}>
            {t('Report output')}
          </Button>
        )}
        {props.onPrint && (
          <Button onClick={props.onPrint}>
            <Printer size={16} className='mr-1.5' />
            {t('Print for the lines')}
          </Button>
        )}
      </div>
    </div>
  )
}

/* ---- What past weeks say ---- */

export function Suppliers(props: { view: ProductionView; tr: Names }) {
  const { t } = useTranslation()
  const { tr } = props
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <header className='grid gap-1'>
        <h2 className={HEADING}>{t('These suppliers are often late')}</h2>
        <p className='text-[13px] text-neutral-500'>{t('The plan still counts on the date they gave. Ask them now, before it is too late.')}</p>
      </header>
      {props.view.risks.map((risk) => (
        <section key={risk.supplier} className='grid gap-3 rounded-2xl bg-ink/[0.04] p-4'>
          <h3 className='text-[16px] font-semibold text-neutral-950'>{tr(risk.supplier)}</h3>
          <div className='grid gap-1.5 text-[13px] text-neutral-600'>
            <span className='flex flex-wrap gap-1' aria-hidden>
              {Array.from({ length: Math.min(risk.came, 24) }, (_, index) => (
                <span key={index} className={`size-3 rounded-[4px] ${index < Math.round((risk.late / risk.came) * Math.min(risk.came, 24)) ? 'bg-amber-500' : 'bg-emerald-500'}`} />
              ))}
            </span>
            {t('{{late}} of {{came}} deliveries late, usually by {{count}} days', { late: risk.late, came: risk.came, count: risk.usual })}
          </div>
          <ul className='grid gap-1 text-[14px] text-neutral-900'>
            {risk.lots.map((lot) => (
              <li key={lot.id} className='flex justify-between gap-3'>
                <span className='min-w-0 truncate'>{tr(lot.name)}</span>
                <span className='shrink-0 text-neutral-500 tabular-nums'>{t('Due {{date}}', { date: formatDay(lot.due) })}</span>
              </li>
            ))}
          </ul>
          <p className='text-[14px] font-medium text-rose-600'>
            {risk.hits.map((hit) => (hit.late === null ? t('{{customer}} would lose its date', { customer: tr(hit.customer) }) : t('{{customer}} would be {{count}} days late', { customer: tr(hit.customer), count: hit.late }))).join(' · ')}
          </p>
        </section>
      ))}
    </div>
  )
}

export function Stoppages(props: { view: ProductionView; tr: Names }) {
  const { t } = useTranslation()
  const { stops } = props.view
  const most = Math.max(...stops.reasons.map((item) => item.lost), 1)
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <header className='grid gap-1'>
        <h2 className={HEADING}>{t('{{amount}} pieces lost in {{count}} days', { amount: formatAmount(stops.lost), count: stops.days })}</h2>
        {stops.before > 0 && <p className={`text-[13px] ${stops.lost > stops.before ? 'text-rose-600' : 'text-emerald-700'}`}>{stops.lost > stops.before ? t('More than the {{amount}} of the days before', { amount: formatAmount(stops.before) }) : t('Down from {{amount}} in the days before', { amount: formatAmount(stops.before) })}</p>}
      </header>
      <ul className='grid gap-3'>
        {stops.reasons.map((item) => (
          <li key={item.reason} className='grid gap-1.5 text-[14px]'>
            <span className='flex justify-between gap-3'>
              <span className='font-medium text-neutral-900'>{t(REASON_WORDS[item.reason])}</span>
              <span className='text-neutral-500 tabular-nums'>{t('{{amount}} pieces, {{count}} times', { amount: formatAmount(item.lost), count: item.times })}</span>
            </span>
            <span className='h-3 rounded-full bg-ink/[0.05]' aria-hidden>
              <motion.span className={`block h-full rounded-full ${REASON_TONES[item.reason]}`} initial={false} animate={{ width: `${(item.lost / most) * 100}%` }} transition={ease(MOTION.chart)} />
            </span>
          </li>
        ))}
      </ul>
      {stops.repeats.length > 0 && (
        <section className='grid gap-2'>
          <h3 className='text-[14px] font-semibold text-neutral-900'>{t('It keeps coming back')}</h3>
          {stops.repeats.map((item) => (
            <p key={`${item.line}:${item.reason}`} className='flex items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-[14px] text-amber-900'>
              <span className='grid size-9 shrink-0 place-items-center rounded-lg bg-surface font-semibold text-neutral-900'>{item.line.slice(0, 3)}</span>
              {t('{{reason}}, {{count}} times on this line', { reason: t(REASON_WORDS[item.reason]), count: item.times })}
            </p>
          ))}
        </section>
      )}
    </div>
  )
}

/* ---- A better order of work ---- */

export function Sequence(props: { spaceId: string; view: ProductionView; tr: Names; busy: boolean; act: Act; onDone: () => void }) {
  const { t } = useTranslation()
  const { spaceId } = props
  const [trial, setTrial] = useState<SequenceTrial | null | 'looking' | 'failed'>('looking')
  useEffect(() => {
    let current = true
    productionApi.findSequence(spaceId).then(
      (answer) => current && setTrial(answer.trial),
      (error: unknown) => {
        if (!current) return
        toast.error(t(message(error)))
        setTrial('failed')
      }
    )
    return () => {
      current = false
    }
  }, [spaceId, t])
  const found = typeof trial === 'object' ? trial : null
  // An order that moves can be one the page does not show.
  const names = useTranslatedMap([...new Set(found ? [...found.moved, ...found.delayed].map((item) => item.customer) : [])])
  const blocked = (found?.delayed.length ?? 0) > 0 && !props.view.rights.direct
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <h2 className={HEADING}>{trial === 'looking' ? t('Ebox is trying other orders of work…') : found ? t('In this order, {{count}} days late become {{after}}', { count: found.days_before, after: found.days_after }) : trial === 'failed' ? t('It did not work just now') : t('Ebox found no better order of work')}</h2>
      {trial === 'looking' && (
        <div className='grid gap-2' aria-busy>
          {[0, 1, 2].map((index) => (
            <div key={index} className='h-14 animate-pulse rounded-2xl bg-ink/[0.05]' />
          ))}
        </div>
      )}
      {trial === null && <p className='text-[14px] text-neutral-600'>{t('The late orders wait for parts or for time, not for their turn. The choices on the page help more.')}</p>}
      {found && (
        <>
          <div className='grid grid-cols-2 gap-2 text-center'>
            {[
              { label: t('Late orders now'), value: found.late_before, tone: 'text-rose-600' },
              { label: t('In the new order'), value: found.late_after, tone: found.late_after > 0 ? 'text-amber-700' : 'text-emerald-600' },
            ].map((item) => (
              <div key={item.label} className='rounded-2xl bg-ink/[0.04] p-4'>
                <span className={`block text-[32px] leading-none font-semibold tabular-nums ${item.tone}`}>{item.value}</span>
                <span className='mt-2 block text-[13px] text-neutral-500'>{item.label}</span>
              </div>
            ))}
          </div>
          <ul className='grid gap-2'>
            {found.moved.map((item) => {
              const earlier = item.was !== null && item.finish !== null && item.finish < item.was
              return (
                <li key={item.id} className='flex items-center gap-3 text-[14px]'>
                  <span className='min-w-0 flex-1 truncate font-medium text-neutral-900'>{names(item.customer)}</span>
                  <span className='flex shrink-0 items-center gap-1.5 tabular-nums'>
                    <span className='text-neutral-500'>{item.was ? formatDay(item.was) : '–'}</span>
                    <ArrowRight size={12} className='text-neutral-400' />
                    <span className={`font-semibold ${earlier ? 'text-emerald-600' : item.late > 0 ? 'text-rose-600' : 'text-neutral-900'}`}>{item.finish ? formatDay(item.finish) : '–'}</span>
                  </span>
                </li>
              )
            })}
          </ul>
          {found.delayed.length > 0 && <p className='text-[14px] font-medium text-rose-600'>{found.delayed.map((item) => (item.late === null ? t('{{customer}} would lose its date', { customer: names(item.customer) }) : t('{{customer}} would be {{count}} days late', { customer: names(item.customer), count: item.late }))).join(' · ')}</p>}
          <Button variant='primary' className='min-h-11' disabled={props.busy || blocked} onClick={() => void props.act(() => productionApi.takeSequence(spaceId, found.ids)).then((done) => done && props.onDone())}>
            {t('Work in this order')}
          </Button>
          {blocked && <p className='text-[13px] text-amber-700'>{t('A director decides this')}</p>}
        </>
      )}
    </div>
  )
}

/* ---- On paper, for the lines ---- */

/** One table a day, large enough to read from beside the machine. It exists only while the print window is open. */
export function PrintPlan(props: { work: LineWork[]; tr: Names; onDone: () => void }) {
  const { t } = useTranslation()
  const { onDone } = props
  useEffect(() => {
    const done = () => onDone()
    window.addEventListener('afterprint', done, { once: true })
    // One frame later the table is laid out.
    const frame = requestAnimationFrame(() => window.print())
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('afterprint', done)
    }
  }, [onDone])
  const dates = [...new Set(props.work.map((item) => item.date))]
  return createPortal(
    <div className='production-print'>
      {dates.map((date) => (
        <section key={date}>
          <h1>{formatDay(date)}</h1>
          <table>
            <thead>
              <tr>
                {[t('Line'), t('Product'), t('Customer'), t('Target'), t('Made'), t('Signature')].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.work
                .filter((item) => item.date === date)
                .map((item) => (
                  <tr key={`${item.line}:${item.order_id}`}>
                    <td>{item.line}</td>
                    <td>
                      {props.tr(item.name)}
                      <small>{item.item}</small>
                    </td>
                    <td>
                      {props.tr(item.customer)}
                      <small>{item.order_id}</small>
                    </td>
                    <td>{formatAmount(item.qty)}</td>
                    <td />
                    <td />
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>,
    document.body
  )
}
