import { ArrowRight, ArrowsDownUp, CaretLeft, CaretRight, Check, CircleNotch, Copy, Lightning, Printer, Sparkle, UploadSimple, Warning } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { productionApi } from '../api-production'
import type { Advice, Choice, Move, Outcome, PlannedOrder, ProductionList, ProductionQuestion, ProductionView, PurchaseRequest, RushInput, RushTrial } from '../api-production'
import { formatAmount, formatDay } from '../format'
import { ease, MOTION } from '../motion'
import { useTranslatedMap } from '../translation'
import { message } from './box'
import { Button } from './button'
import { DateField, Picker, Segmented, Toggle } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { Figures, Parts, PrintPlan, Sequence, Stoppages, Suppliers, Today } from './production-more'
import type { MoreKind } from './production-more'
import { Sheet } from './sheet'
import { ShopReports } from './shop-report'
import { SubtleNumber } from './subtle-number'
import { systemName, SYSTEMS } from './systems'
import { TranslatedText } from './translatable'

/**
 * The production desk, in the order it is needed: the one thing to decide
 * next, when each order finishes against the day it was promised, and then a
 * few figures that open into parts, lines, suppliers, and stoppages. The
 * server works every figure out; nothing here calculates a date.
 */

const CARD = 'rounded-[20px] border border-ink/[0.06] bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)] md:p-6'
const FIELD = 'h-11 w-full min-w-0 rounded-xl bg-ink/[0.05] px-3.5 text-[15px] text-neutral-900 tabular-nums outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-[#0a7cff]/40'

export function useProduction(spaceId: string, active: boolean, stamp: number) {
  const [view, setView] = useState<ProductionView | null>(null)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!active) return
    productionApi.get(spaceId).then(
      (next) => {
        setView(next)
        setFailed('')
      },
      (error: unknown) => setFailed(message(error))
    )
  }, [spaceId, active, stamp])
  return { view, setView, failed }
}

/** Every name in the plan in the reader's language. */
function useNames(view: ProductionView | null) {
  return useTranslatedMap(
    view
      ? [
          ...new Set([
            ...(view.plan?.orders.flatMap((order) => [order.name, order.customer, ...order.waits_for, ...order.parts.map((part) => part.name)]) ?? []),
            ...(view.plan?.materials.flatMap((item) => [item.name, ...item.substitutes.map((other) => other.name)]) ?? []),
            ...view.questions.map((question) => question.name),
            ...view.products.map((product) => product.name),
            ...view.today.work.map((work) => work.name),
            ...(view.next?.work.flatMap((work) => [work.name, work.customer]) ?? []),
            ...view.advice.flatMap((advice) => advice.options.flatMap((option) => [option.party, option.name, option.wanted_name ?? ''])),
            ...view.risks.flatMap((risk) => [risk.supplier, ...risk.lots.map((lot) => lot.name), ...risk.hits.map((hit) => hit.customer)]),
            ...view.purchase.requests.flatMap((request) => request.lines.map((line) => line.name)),
          ]),
        ].filter(Boolean)
      : []
  )
}

export function useProductionHeadline(view: ProductionView | null): string {
  const { t } = useTranslation()
  const late = view?.plan?.orders.filter((order) => order.late > 0).sort((a, b) => b.late - a.late) ?? []
  const tr = useTranslatedMap(late[0] ? [late[0].customer] : [])
  if (!view) return ''
  if (view.missing.length > 0) return t('{{count}} lists are still missing', { count: view.missing.length })
  if (!view.plan) return t('{{count}} questions before the plan can be worked out', { count: view.questions.filter((question) => question.blocking).length })
  const undated = view.plan.orders.filter((order) => !order.finish).length
  if (late.length === 1) return t('{{customer}} will be {{count}} days late', { customer: tr(late[0]!.customer), count: late[0]!.late })
  if (late.length > 1) return t('{{count}} of {{total}} orders will be late', { count: view.plan.late_count, total: view.plan.order_count })
  return undated > 0 ? t('{{count}} orders have no date yet', { count: undated }) : view.plan.order_count === 0 ? t('No open orders') : t('All {{count}} orders are on time', { count: view.plan.order_count })
}

type Open = { kind: 'order'; id: string } | { kind: 'rush' } | { kind: 'sequence' } | { kind: MoreKind } | { kind: 'report' } | { kind: 'letter'; order: string; choice: Choice }

export function ProductionDesk(props: { spaceId: string; meId: number; view: ProductionView; onView: (view: ProductionView) => void; onPick: () => void; onSources: () => void }) {
  const { t } = useTranslation()
  const { spaceId, view, onView } = props
  const tr = useNames(view)
  const [open, setOpen] = useState<Open | null>(null)
  const close = useCallback(() => setOpen(null), [])
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const printed = useCallback(() => setPrinting(false), [])
  /** Runs a change and shows the plan it leads to; the plan shown never comes from before it. */
  const act = async (work: () => Promise<ProductionView>): Promise<boolean> => {
    setBusy(true)
    try {
      onView(await work())
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    } finally {
      setBusy(false)
    }
  }
  const { plan, rights } = view
  const order = open?.kind === 'order' ? plan?.orders.find((item) => item.id === open.id) : undefined
  const floor = rights.report && !rights.plan
  const sequence = view.settled.find((move) => move.kind === 'sequence' && move.state === 'agreed')
  return (
    <div className='grid grid-cols-[minmax(0,1fr)] gap-4'>
      {floor && (
        <section className={CARD}>
          <ShopReports spaceId={spaceId} meId={props.meId} view={view} onView={onView} />
        </section>
      )}
      {view.stale && (
        <section className='flex flex-wrap items-center gap-3 rounded-[20px] bg-amber-50 px-5 py-4 text-[14px] text-amber-900' role='status'>
          <Warning size={20} weight='fill' className='shrink-0 text-amber-600' />
          <span className='min-w-0 flex-1 basis-60'>{t('The stock list is over a day old, so no date is certain.')}</span>
          {rights.plan && (
            <Button disabled={busy} onClick={view.connection ? () => void act(() => productionApi.sync(spaceId)) : props.onPick}>
              {view.connection ? t('Read it again') : t('Bring a new stock list')}
            </Button>
          )}
        </section>
      )}
      {!plan && <Lists view={view} onOpen={props.onSources} onPick={rights.plan ? props.onPick : undefined} />}
      {rights.plan && <Queue view={view} tr={tr} busy={busy} act={act} spaceId={spaceId} onPick={props.onPick} onPrint={() => setPrinting(true)} onLetter={(id, choice) => setOpen({ kind: 'letter', order: id, choice })} />}
      {plan && plan.orders.length > 0 && (
        <section className={CARD}>
          <Timeline view={view} tr={tr} onOpen={(id) => setOpen({ kind: 'order', id })} />
          {sequence && (
            <p className='mt-4 flex flex-wrap items-center gap-2 text-[13px] text-neutral-500'>
              {t('The lines work in the order Ebox found.')}
              {rights.plan && (
                <button type='button' disabled={busy} onClick={() => void act(() => productionApi.settle(spaceId, sequence.id, 'cancelled'))} className='min-h-9 font-medium text-[#0a6be0]'>
                  {t('Take it back')}
                </button>
              )}
            </p>
          )}
          {rights.plan && !view.stale && (
            <div className='mt-5 flex flex-wrap gap-2'>
              <Button onClick={() => setOpen({ kind: 'rush' })}>
                <Lightning size={16} weight='fill' className='mr-1.5 text-amber-500' />
                {t('Can we take a rush order?')}
              </Button>
              {view.can_reorder && (
                <Button onClick={() => setOpen({ kind: 'sequence' })}>
                  <ArrowsDownUp size={16} className='mr-1.5 text-violet-600' />
                  {t('Find a better order of work')}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      <Figures view={view} tr={tr} onOpen={(kind) => setOpen({ kind })} />

      {order && (
        <Sheet label={order.customer} onClose={close} wide>
          <OrderDetail order={order} tr={tr} />
          {rights.plan &&
            view.settled
              .filter((move) => move.state === 'agreed' && (((move.kind === 'rush' || move.kind === 'split') && move.target === order.id) || (move.kind === 'substitute' && move.helps === order.id)))
              .map((move) => (
                <div key={move.id} className='px-5 pb-5'>
                  <Button disabled={busy} onClick={() => void act(() => productionApi.settle(spaceId, move.id, 'cancelled')).then((done) => done && close())}>
                    {move.kind === 'rush' ? t('Take this order out') : move.kind === 'split' ? t('Deliver it all at once again') : t('Go back to the usual part')}
                  </Button>
                </div>
              ))}
        </Sheet>
      )}
      {open?.kind === 'rush' && (
        <Sheet label={t('Can we take a rush order?')} onClose={close} wide>
          <Rush spaceId={spaceId} view={view} tr={tr} busy={busy} act={act} onDone={close} />
        </Sheet>
      )}
      {open?.kind === 'sequence' && (
        <Sheet label={t('Find a better order of work')} onClose={close} wide>
          <Sequence spaceId={spaceId} view={view} tr={tr} busy={busy} act={act} onDone={close} />
        </Sheet>
      )}
      {open?.kind === 'parts' && plan && (
        <Sheet label={t('Parts to buy')} onClose={close} wide>
          <Parts spaceId={spaceId} view={view} tr={tr} busy={busy} act={act} />
        </Sheet>
      )}
      {open?.kind === 'today' && (
        <Sheet label={t('Today on the lines')} onClose={close}>
          <Today view={view} tr={tr} onReport={rights.report && !floor ? () => setOpen({ kind: 'report' }) : undefined} onPrint={rights.plan ? () => setPrinting(true) : undefined} />
        </Sheet>
      )}
      {open?.kind === 'suppliers' && (
        <Sheet label={t('Suppliers often late')} onClose={close} wide>
          <Suppliers view={view} tr={tr} />
        </Sheet>
      )}
      {open?.kind === 'stops' && (
        <Sheet label={t('Lost to stoppages')} onClose={close} wide>
          <Stoppages view={view} tr={tr} />
        </Sheet>
      )}
      {printing && <PrintPlan work={view.next?.work.length ? view.next.work : view.today.work} tr={tr} onDone={printed} />}
      {open?.kind === 'letter' && (
        <Sheet label={t('Letter')} onClose={close} wide>
          <Letter spaceId={spaceId} order={open.order} choice={open.choice} busy={busy} act={act} onDone={close} />
        </Sheet>
      )}
      {open?.kind === 'report' && (
        <Sheet label={t('Today on the lines')} onClose={close}>
          <div className='px-5 pt-4 pb-6'>
            <ShopReports spaceId={spaceId} meId={props.meId} view={view} onView={onView} />
          </div>
        </Sheet>
      )}
    </div>
  )
}

export type Names = (text: string) => string
export type Act = (work: () => Promise<ProductionView>) => Promise<boolean>

/* ---- Orders against time ---- */

const SHOWN = 7
const LEFT = 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[11rem_minmax(0,1fr)_7rem]'
function Timeline(props: { view: ProductionView; tr: Names; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const { tr } = props
  const plan = props.view.plan!
  const day = (date: string | null) => (date ? plan.workdays.findLastIndex((item) => item <= date) : -1)
  const last = Math.max(...plan.orders.flatMap((order) => [day(order.finish), day(order.due)]))
  // Far-off orders are cut at the edge; their row still says the date.
  const span = Math.max(8, Math.min(24, last + 2, plan.workdays.length))
  const every = span > 16 ? 3 : span > 10 ? 2 : 1
  const locked = new Set(props.view.release?.dates)
  const at = (index: number) => `${(Math.max(0, Math.min(span, index)) / span) * 100}%`
  const short = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(i18n.language, { day: 'numeric', month: 'numeric', timeZone: 'UTC' })
  const [all, setAll] = useState(false)
  // Late orders and those without a date come first; the plan's own order stays.
  const first = new Set([...plan.orders].sort((a, b) => Number(b.late > 0 || !b.finish) - Number(a.late > 0 || !a.finish)).slice(0, SHOWN))
  const shown = all ? plan.orders : plan.orders.filter((order) => first.has(order))
  const anyHold = shown.some((order) => order.start && order.waits_for.length > 0)
  return (
    <div>
      <div className={`grid gap-x-4 max-md:hidden ${LEFT}`} aria-hidden>
        <span />
        <span className='grid text-[12px] text-neutral-500 tabular-nums' style={{ gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` }}>
          {plan.workdays.slice(0, span).map((date, index) => (
            <span key={date} className={`overflow-visible pb-1.5 whitespace-nowrap ${locked.has(date) ? 'font-semibold text-neutral-900' : ''}`}>
              {index % every === 0 ? short(date) : ''}
            </span>
          ))}
        </span>
      </div>
      <ul className='grid gap-0.5'>
        {shown.map((order) => {
          const [start, finish, due] = [day(order.start), day(order.finish), day(order.due)]
          const free = Math.max(0, ...plan.orders.filter((other) => other.line === order.line && other.id !== order.id && other.finish && order.start && other.finish <= order.start).map((other) => day(other.finish) + 1))
          const late = order.late > 0
          const end = !order.finish ? t('No date yet') : late ? t('Late by {{count}} days', { count: order.late }) : t('Done {{date}}', { date: short(order.finish) })
          return (
            <li key={order.id}>
              <button
                type='button'
                onClick={() => props.onOpen(order.id)}
                className={`t-hover -mx-2 grid w-[calc(100%+1rem)] items-center gap-x-4 gap-y-1.5 rounded-xl px-2 py-2 text-left [@media(hover:hover)]:hover:bg-ink/[0.03] ${LEFT}`}
              >
                <span className='min-w-0'>
                  <span className='block truncate text-[14px] font-medium text-neutral-900'>{tr(order.customer)}</span>
                  <span className='block truncate text-[12px] text-neutral-500 tabular-nums'>
                    {tr(order.name)} · {formatAmount(order.qty)}
                  </span>
                </span>
                <span
                  className='relative h-8 max-md:order-last max-md:col-span-2'
                  style={{ backgroundImage: 'linear-gradient(90deg, color-mix(in srgb, var(--ink) 8%, transparent) 1px, transparent 1px)', backgroundSize: `${100 / span}% 100%` }}
                  aria-hidden
                >
                  {order.start && order.waits_for.length > 0 && start > free && <span className='production-hold absolute inset-y-2 rounded-md' style={{ left: at(free), width: `calc(${at(start)} - ${at(free)})` }} />}
                  {order.finish ? (
                    <motion.span
                      className={`absolute inset-y-2 rounded-md ${late ? 'bg-rose-500' : 'bg-[#0a7cff]'}`}
                      initial={false}
                      animate={{ left: at(start), width: `${((Math.min(span, finish + 1) - Math.min(span, start)) / span) * 100}%` }}
                      transition={ease(MOTION.chart)}
                    />
                  ) : (
                    <span className='absolute inset-y-2 left-0 w-full rounded-md border border-dashed border-amber-500/60' />
                  )}
                  {due < span && <span className='absolute inset-y-0 w-0.5 -translate-x-full rounded-full bg-neutral-900' style={{ left: at(due + 1) }} />}
                </span>
                <span className={`text-right text-[13px] tabular-nums md:text-left ${late ? 'font-semibold text-rose-600' : order.finish ? 'text-neutral-500' : 'text-amber-700'}`}>{end}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <p className='mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-neutral-500'>
        <Key look='h-2.5 w-4 rounded-[3px] bg-[#0a7cff]'>{t('Being made')}</Key>
        {plan.late_count > 0 && <Key look='h-2.5 w-4 rounded-[3px] bg-rose-500'>{t('Will be late')}</Key>}
        {anyHold && <Key look='production-hold h-2.5 w-4 rounded-[3px]'>{t('Waiting for parts')}</Key>}
        <Key look='h-3.5 w-0.5 bg-neutral-900'>{t('Promised day')}</Key>
        {all && plan.order_count > plan.orders.length && <span>{t('{{count}} more orders are on time', { count: plan.order_count - plan.orders.length })}</span>}
        {!all && plan.orders.length > shown.length && (
          <button type='button' onClick={() => setAll(true)} className='ml-auto min-h-9 text-[13px] font-medium text-[#0a6be0]'>
            {t('Show all {{count}} orders', { count: plan.order_count })}
          </button>
        )}
      </p>
    </div>
  )
}
export function Key(props: { look: string; children: ReactNode }) {
  return (
    <span className='inline-flex items-center gap-1.5'>
      <span className={`inline-block shrink-0 ${props.look}`} aria-hidden />
      {props.children}
    </span>
  )
}

/** Why an order finishes when it does, in one sentence and its parts. */
function OrderDetail(props: { order: PlannedOrder; tr: Names }) {
  const { t } = useTranslation()
  const { order, tr } = props
  const parts = [...order.parts].sort((a, b) => Number(order.waits_for.includes(b.name)) - Number(order.waits_for.includes(a.name)))
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <header className='pr-8'>
        <h2 className='text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{tr(order.customer)}</h2>
        <p className='text-[14px] text-neutral-500 tabular-nums'>
          {tr(order.name)} · {formatAmount(order.qty)} · {order.id}
        </p>
      </header>
      <dl className='grid grid-cols-3 gap-2 text-[13px] text-neutral-500'>
        {[
          [t('Starts'), order.start ? formatDay(order.start) : '–', ''],
          [t('Finishes'), order.finish ? formatDay(order.finish) : '–', order.late > 0 ? 'text-rose-600' : ''],
          [t('Promised'), formatDay(order.due), ''],
        ].map(([label, value, tone]) => (
          <div key={label} className='rounded-xl bg-ink/[0.04] px-3 py-2.5'>
            <dt>{label}</dt>
            <dd className={`mt-0.5 text-[15px] font-semibold tabular-nums ${tone || 'text-neutral-900'}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <p className='text-[15px] leading-relaxed text-neutral-800'>
        {order.waits_for.length > 0 && order.start
          ? t('It starts on {{date}}, when {{parts}} can be used.', { date: formatDay(order.start), parts: order.waits_for.map(tr).join(', ') })
          : order.finish
            ? t('Every part is here; it starts when line {{line}} is free.', { line: order.line })
            : t('The plan still lacks something for this order. The question is on the page.')}
        {order.uncertain && ` ${t('It counts on a delivery whose date has passed.')}`}
      </p>
      {parts.length > 0 && (
        <table className='w-full border-collapse text-[13px] tabular-nums'>
          <thead className='text-neutral-500'>
            <tr className='[&>th]:border-b [&>th]:border-ink/[0.08] [&>th]:py-2 [&>th]:pl-2 [&>th]:text-right [&>th]:font-normal'>
              <th className='!pl-0 !text-left'>{t('Part')}</th>
              <th>{t('In stock')}</th>
              <th>{t('On its way')}</th>
              <th>{t('To buy')}</th>
              <th>{t('Usable')}</th>
            </tr>
          </thead>
          <tbody className='text-neutral-800'>
            {parts.map((part) => (
              <tr key={part.item} className='[&>td]:border-b [&>td]:border-ink/[0.05] [&>td]:py-2 [&>td]:pl-2 [&>td]:text-right'>
                <td className='!pl-0 !text-left font-medium [overflow-wrap:anywhere]'>{tr(part.name)}</td>
                <td>{formatAmount(part.stock)}</td>
                <td>{formatAmount(part.coming)}</td>
                <td className={part.buy > 0 ? 'font-semibold text-rose-600' : ''}>{formatAmount(part.buy)}</td>
                <td className={order.waits_for.includes(part.name) ? 'font-semibold text-neutral-950' : 'text-neutral-500'}>{part.usable_on ? formatDay(part.usable_on) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {order.part_count > parts.length && <p className='text-[13px] text-neutral-500'>{t('{{count}} more parts are in place', { count: order.part_count - parts.length })}</p>}
    </div>
  )
}

/* ---- What to decide next ---- */

function Queue(props: { view: ProductionView; tr: Names; busy: boolean; act: Act; spaceId: string; onPick: () => void; onPrint: () => void; onLetter: (order: string, choice: Choice) => void }) {
  const { t } = useTranslation()
  const { view, tr, busy, act, spaceId } = props
  const [at, setAt] = useState(0)
  const items: { key: string; body: ReactNode }[] = [
    ...view.purchase.requests.filter((request) => request.state === 'unknown').map((request) => ({ key: request.id, body: <Arrived request={request} view={view} tr={tr} busy={busy} onFound={(found) => void act(() => productionApi.foundPurchase(spaceId, request.id, found))} /> })),
    ...view.waiting.map((move) => ({ key: move.id, body: <Waiting move={move} tr={tr} busy={busy} onSettle={(state) => void act(() => productionApi.settle(spaceId, move.id, state))} /> })),
    // A row left out is an order or a part the plan does not know of, so it is said here and not only beside the list.
    ...view.lists.filter((list) => list.notes.unreadable?.length).map((list) => ({ key: `unread:${list.kind}`, body: <Unread list={list} onPick={props.onPick} /> })),
    ...view.questions.map((question) => ({ key: question.key, body: <Question question={question} tr={tr} busy={busy} onPick={props.onPick} onAnswer={(value) => void act(() => productionApi.answer(spaceId, question.key, value))} /> })),
    ...view.advice.map((advice) => ({
      key: `advice:${advice.order}`,
      body: <Choices advice={advice} view={view} tr={tr} busy={busy} onChoose={(choice) => (choice.kind === 'overtime' || choice.kind === 'substitute' ? void act(() => productionApi.choose(spaceId, { order: advice.order, kind: choice.kind, target: choice.target, wanted: choice.wanted })) : props.onLetter(advice.order, choice))} />,
    })),
    ...(view.next && !view.next.published && view.next.work.length > 0 && !view.stale ? [{ key: 'publish', body: <Publish view={view} tr={tr} busy={busy} onPrint={props.onPrint} onPublish={() => void act(() => productionApi.publish(spaceId))} /> }] : []),
  ]
  if (items.length === 0) return null
  const index = Math.min(at, items.length - 1)
  const total = items.length + view.question_count - view.questions.length
  return (
    <section className={CARD} aria-label={t('Waiting for you')}>
      <header className='mb-2 flex min-h-7 items-center text-[13px]'>
        <h2 className='font-semibold text-[#0a6be0]'>{t('Waiting for you')}</h2>
        {items.length > 1 && (
          <span className='ml-auto flex items-center gap-0.5 text-neutral-500'>
            <button type='button' aria-label={t('Previous')} disabled={index === 0} onClick={() => setAt(index - 1)} className='t-press t-press--icon flex size-9 items-center justify-center rounded-full hover:bg-ink/[0.05] disabled:opacity-30'>
              <CaretLeft size={14} />
            </button>
            <span className='min-w-10 text-center tabular-nums'>
              {index + 1} / <SubtleNumber value={total} />
            </span>
            <button type='button' aria-label={t('Next')} disabled={index === items.length - 1} onClick={() => setAt(index + 1)} className='t-press t-press--icon flex size-9 items-center justify-center rounded-full hover:bg-ink/[0.05] disabled:opacity-30'>
              <CaretRight size={14} />
            </button>
          </span>
        )}
      </header>
      <AnimatePresence mode='wait' initial={false}>
        <motion.div key={items[index]!.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease(MOTION.swap)}>
          {items[index]!.body}
        </motion.div>
      </AnimatePresence>
    </section>
  )
}

const TITLE = 'text-[17px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950 [overflow-wrap:anywhere]'

/** What a choice does to the plan: when the order is done, whom it delays, what more to buy. */
function Effects(props: { result: Outcome; tr: Names }) {
  const { t } = useTranslation()
  const { result, tr } = props
  return (
    <span className='grid gap-0.5 text-[13px] text-neutral-500'>
      <span className='tabular-nums'>
        {result.finish ? (result.late > 0 ? t('Done {{date}}, still {{count}} days late', { date: formatDay(result.finish), count: result.late }) : t('Done {{date}}, on time', { date: formatDay(result.finish) })) : t('No date yet')}
      </span>
      {result.delayed.map((order) => (
        <span key={order.id} className='font-medium text-rose-600'>
          {order.late === null ? t('{{customer}} would lose its date', { customer: tr(order.customer) }) : t('{{customer}} will be {{count}} days late', { customer: tr(order.customer), count: order.late })}
        </span>
      ))}
      {result.buy.map((part) => (
        <span key={part.item} className='tabular-nums'>
          {t('Buy {{amount}} more {{part}}', { amount: formatAmount(part.more), part: tr(part.name) })}
        </span>
      ))}
    </span>
  )
}

function Suggested() {
  const { t } = useTranslation()
  return (
    <span className='inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[12px] font-medium text-violet-700'>
      <Sparkle size={12} weight='fill' />
      {t('Ebox suggests')}
    </span>
  )
}

function Option(props: { suggested: boolean; title: string; disabled: boolean; note?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type='button'
      disabled={props.disabled}
      onClick={props.onClick}
      className={`t-press grid content-start justify-items-start gap-1.5 rounded-2xl border p-4 text-left disabled:cursor-not-allowed ${props.suggested ? 'border-violet-300 bg-violet-50/40' : 'border-ink/[0.1]'} [@media(hover:hover)]:enabled:hover:border-[#0a7cff]`}
    >
      {props.suggested && <Suggested />}
      <span className='flex w-full items-start gap-2 text-[15px] leading-snug font-semibold text-neutral-950'>
        <span className='min-w-0 flex-1'>{props.title}</span>
        <ArrowRight size={16} className='mt-0.5 shrink-0 text-neutral-400' />
      </span>
      {props.children}
      {props.note && <span className='text-[12px] text-amber-700'>{props.note}</span>}
    </button>
  )
}

function Choices(props: { advice: Advice; view: ProductionView; tr: Names; busy: boolean; onChoose: (choice: Choice) => void }) {
  const { t } = useTranslation()
  const { advice, tr, view } = props
  const order = view.plan?.orders.find((item) => item.id === advice.order)
  const best = advice.options.find((choice) => choice.recommended)
  const title = (choice: Choice) => {
    // For another part, `wanted` is its code and not a day.
    const date = choice.kind === 'substitute' ? '' : formatDay(choice.wanted)
    if (choice.kind === 'supplier') return t('Ask {{party}} to deliver on {{date}}', { party: tr(choice.party), date })
    if (choice.kind === 'overtime') return t('Overtime on line {{line}} until {{date}}', { line: choice.target, date })
    if (choice.kind === 'split') return t('Deliver {{amount}} on time, the rest on {{date}}', { amount: formatAmount(choice.qty ?? 0), date })
    if (choice.kind === 'substitute') return t('Use {{other}} instead of {{part}}', { other: tr(choice.wanted_name ?? choice.wanted), part: tr(choice.name) })
    return t('Agree on {{date}} with the customer', { date })
  }
  return (
    <div className='grid gap-4'>
      <h3 className={TITLE}>
        {advice.waits_for.length > 0
          ? t('{{customer}} waits for {{parts}} and will be {{count}} days late', { customer: tr(order?.customer ?? advice.order), parts: advice.waits_for.map(tr).join(', '), count: advice.late })
          : t('{{customer}} will be {{count}} days late', { customer: tr(order?.customer ?? advice.order), count: advice.late })}
      </h3>
      <div className='grid gap-2.5 md:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]'>
        {advice.options.map((choice) => {
          const blocked = (choice.result.delayed.length > 0 || choice.kind === 'substitute') && !view.rights.direct
          return (
            <Option key={`${choice.kind}:${choice.target}:${choice.wanted}`} suggested={choice.recommended} title={title(choice)} disabled={props.busy || blocked} note={blocked ? t('A director decides this') : undefined} onClick={() => props.onChoose(choice)}>
              <Effects result={choice.result} tr={tr} />
            </Option>
          )
        })}
      </div>
      {best && (
        <details className='group text-[13px]'>
          <summary className='inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-lg text-[#0a6be0] [&::-webkit-details-marker]:hidden'>
            <CaretRight size={12} className='transition-[rotate] duration-(--motion-swap) group-open:rotate-90' />
            {t('Why this one')}
          </summary>
          <dl className='mt-1 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-neutral-800 [&>dt]:text-neutral-500'>
            <dt>{t('Worked out')}</dt>
            <dd>{best.kind === 'customer' ? t('Nothing else keeps the promise without delaying another order.') : t('It keeps the promise and delays nobody.')}</dd>
            {best.kind !== 'overtime' && (
              <>
                <dt>{t('Before')}</dt>
                <dd>{best.past.asked === 0 ? t('Never asked before') : t('Agreed {{agreed}} of {{asked}} times', best.past)}</dd>
              </>
            )}
            <dt>{t('Not known')}</dt>
            <dd>{best.kind === 'supplier' ? t('What hurrying costs') : best.kind === 'overtime' ? t('Whether enough people can stay') : t('Whether the customer can wait')}</dd>
            <dt>{t('Changes it')}</dt>
            <dd>{best.kind === 'overtime' ? t('A line that makes less than planned') : t('A no: the other choices then come back')}</dd>
          </dl>
        </details>
      )}
    </div>
  )
}

function Unread(props: { list: ProductionList; onPick: () => void }) {
  const { t } = useTranslation()
  const cells = props.list.notes.unreadable!
  return (
    <div className='grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]'>
      <div className='grid gap-1.5'>
        <h3 className={TITLE}>{t('{{list}}: {{count}} rows are not in the plan', { list: t(LIST_WORDS[props.list.kind]), count: new Set(cells.map((cell) => cell.row)).size })}</h3>
        <ul className='flex flex-wrap gap-1.5 text-[13px]'>
          {cells.slice(0, 4).map((cell) => (
            <li key={`${cell.row}:${cell.column}`} className='rounded-lg bg-amber-50 px-2.5 py-1 text-amber-900'>
              {t('Row {{row}}, {{column}}: “{{text}}”', { row: cell.row, column: cell.column, text: cell.text })}
            </li>
          ))}
        </ul>
      </div>
      <Button className='min-h-11' onClick={props.onPick}>
        <UploadSimple size={16} className='mr-1.5' />
        {t('Bring the corrected sheet')}
      </Button>
    </div>
  )
}

function Waiting(props: { move: Move; tr: Names; busy: boolean; onSettle: (state: 'agreed' | 'refused' | 'cancelled') => void }) {
  const { t } = useTranslation()
  const { move, busy } = props
  return (
    <div className='grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]'>
      <div className='grid gap-1'>
        <h3 className={TITLE}>{move.qty ? t('Did {{party}} agree to {{amount}} first and the rest on {{date}}?', { party: props.tr(move.party), amount: formatAmount(move.qty), date: formatDay(move.wanted) }) : t('Did {{party}} agree to {{date}}?', { party: props.tr(move.party), date: formatDay(move.wanted) })}</h3>
        <p className='text-[13px] text-neutral-500'>{t('Until then the plan counts on {{date}}.', { date: formatDay(move.was) })}</p>
      </div>
      <div className='flex flex-wrap gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1'>
        <Button variant='primary' disabled={busy} onClick={() => props.onSettle('agreed')}>
          {t('They agreed')}
        </Button>
        <Button disabled={busy} onClick={() => props.onSettle('refused')}>
          {t('They refused')}
        </Button>
        <Button disabled={busy} onClick={() => props.onSettle('cancelled')}>
          {t('Take it back')}
        </Button>
      </div>
    </div>
  )
}

/** A purchase request that got no answer: only someone looking there knows whether it was made. */
function Arrived(props: { request: PurchaseRequest; view: ProductionView; tr: Names; busy: boolean; onFound: (found: boolean) => void }) {
  const { t } = useTranslation()
  const { request, view } = props
  const system = view.connection?.vendor === request.vendor ? systemName({ system: request.vendor, name: view.connection.name }, t) : t(SYSTEMS[request.vendor].label)
  return (
    <div className='grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]'>
      <div className='grid gap-1'>
        <h3 className={TITLE}>{t('Is the purchase request in {{system}}?', { system })}</h3>
        <p className='text-[13px] text-neutral-500'>{t('No answer came back. Look there for {{parts}}, so it is not bought twice.', { parts: request.lines.map((line) => `${props.tr(line.name)} ${formatAmount(line.qty)}`).join(', ') })}</p>
      </div>
      <div className='flex flex-wrap gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1'>
        <Button variant='primary' disabled={props.busy} onClick={() => props.onFound(true)}>
          {t('Yes, it is there')}
        </Button>
        <Button disabled={props.busy} onClick={() => props.onFound(false)}>
          {t('No, it is not')}
        </Button>
      </div>
    </div>
  )
}

function Question(props: { question: ProductionQuestion; tr: Names; busy: boolean; onAnswer: (value: unknown) => void; onPick: () => void }) {
  const { t } = useTranslation()
  const { question, busy } = props
  const name = props.tr(question.name)
  const [value, setValue] = useState('')
  const [line, setLine] = useState<string | null>(question.kind === 'rate' ? (question.lines[0] ?? null) : null)
  const [other, setOther] = useState('')
  const ask = {
    unit: () => t('How many {{base}} of {{name}} are in one {{unit}}?', { base: question.kind === 'unit' ? question.base : '', unit: question.kind === 'unit' ? question.unit : '', name }),
    lead: () => t('How many working days does it take to buy {{name}}?', { name }),
    rate: () => t('How many {{name}} are made in a day, and on which line?', { name }),
    arrived: () => (question.kind === 'arrived' ? t('Have the {{amount}} {{name}} due on {{date}} arrived?', { amount: formatAmount(question.qty), name, date: formatDay(question.due) }) : ''),
    left_in: () => (question.kind === 'left_in' ? t('Of {{amount}} {{name}} ordered, how many are still to come?', { amount: formatAmount(question.qty), name }) : ''),
    left_out: () => (question.kind === 'left_out' ? t('Of {{amount}} {{name}}, how many are still to ship to {{customer}}?', { amount: formatAmount(question.qty), name, customer: question.customer }) : ''),
    bom: () => (question.kind === 'bom' && question.loop ? t('The parts list of {{name}} contains itself', { name }) : t('Which parts does {{name}} need?', { name })),
    process: () => t('Which step finishes {{name}}?', { name }),
  }[question.kind]()
  const why =
    question.kind === 'process' ? t('The MES counts every step. Only pieces that pass the last one are done.') : question.kind === 'unit' ? t('Without it the stock cannot be counted, so there is no plan yet.') : question.kind === 'lead' ? t('It must be bought, and no list says how long that takes.') : question.kind === 'arrived' ? question.supplier : question.kind === 'left_in' ? t('{{name}} delivered part of it, and the system does not say how much.', { name: question.supplier }) : question.kind === 'bom' ? t('Its orders have no date until the parts list has it.') : question.kind === 'rate' ? t('Its orders have no date until this is known.') : ''
  const number = Number(value)
  const valid = value !== '' && Number.isFinite(number) && (number > 0 || question.kind === 'left_in' || question.kind === 'left_out')
  const input = <input inputMode='decimal' value={value} aria-label={ask} placeholder={question.kind === 'rate' ? t('Pieces a day') : question.kind === 'lead' ? t('Working days') : t('Quantity')} onChange={(event) => setValue(event.target.value.replace(/[^\d.]/g, ''))} className={`${FIELD} max-w-44`} />
  const save = (answer: unknown) => (
    <Button variant='primary' className='min-h-11' disabled={busy || !valid || (question.kind === 'rate' && !(line ?? other.trim()))} onClick={() => props.onAnswer(answer)}>
      {t('Save')}
    </Button>
  )
  return (
    <div className='grid gap-4'>
      <div className='grid gap-1'>
        <h3 className={TITLE}>{ask}</h3>
        {why && <p className='text-[13px] text-neutral-500'>{why}</p>}
      </div>
      <div className='flex flex-wrap items-center gap-2'>
        {question.kind === 'lead' &&
          [3, 5, 7, 15].map((days) => (
            <Button key={days} className='min-h-11' disabled={busy} onClick={() => props.onAnswer(days)}>
              {t('{{count}} days', { count: days })}
            </Button>
          ))}
        {question.kind === 'process' &&
          question.processes.map((process) => (
            <Button key={process.name} className='min-h-11 gap-2' disabled={busy} onClick={() => props.onAnswer(process.name)}>
              <TranslatedText text={process.name} />
              <span className='font-normal text-neutral-500 tabular-nums'>{formatAmount(process.qty)}</span>
            </Button>
          ))}
        {question.kind === 'arrived' && (
          <>
            <Button variant='primary' className='min-h-11' disabled={busy} onClick={() => props.onAnswer('yes')}>
              {t('Yes, they are here')}
            </Button>
            <span className='text-[13px] text-neutral-500'>{t('Not yet, they come on')}</span>
            <DateField label={t('New date')} value={value} onChange={(date) => date && props.onAnswer(date)} className='h-11 w-40' disabled={busy} />
          </>
        )}
        {question.kind === 'bom' && (
          <Button variant='primary' className='min-h-11' onClick={props.onPick}>
            <UploadSimple size={16} className='mr-1.5' />
            {t('Bring the parts list')}
          </Button>
        )}
        {question.kind === 'rate' && (
          <>
            {question.lines.length > 0 && <Picker label={t('Line')} value={line} placeholder={t('Another line')} onChange={setLine} options={question.lines.map((id) => ({ value: id, label: t('Line {{line}}', { line: id }) }))} className='h-11 min-w-32' />}
            {line === null && <input value={other} placeholder={t('Name of the line')} aria-label={t('Name of the line')} maxLength={40} onChange={(event) => setOther(event.target.value)} className={`${FIELD} max-w-44`} />}
          </>
        )}
        {question.kind !== 'arrived' && question.kind !== 'bom' && question.kind !== 'process' && (
          <>
            {input}
            {save(question.kind === 'rate' ? { line: line ?? other.trim(), per_day: number } : number)}
          </>
        )}
      </div>
    </div>
  )
}

function Publish(props: { view: ProductionView; tr: Names; busy: boolean; onPublish: () => void; onPrint: () => void }) {
  const { t } = useTranslation()
  const { view, tr } = props
  const next = view.next!
  const blocked = next.changed && !view.rights.direct
  return (
    <div className='grid gap-4'>
      <h3 className={TITLE}>{next.changed ? t('Send the lines a changed plan?') : t('Send the next days to the lines?')}</h3>
      <ul className='grid gap-2 md:grid-cols-2'>
        {next.work.map((work) => (
          <li key={`${work.date}:${work.line}:${work.order_id}`} className='flex items-center gap-3 rounded-xl bg-ink/[0.04] px-3.5 py-2.5 text-[13px]'>
            <span className='grid size-9 shrink-0 place-items-center rounded-lg bg-surface text-[14px] font-semibold text-neutral-900'>{work.line.slice(0, 3)}</span>
            <span className='min-w-0 flex-1'>
              <span className='block truncate font-medium text-neutral-900'>{tr(work.name)}</span>
              <span className='block truncate text-neutral-500 tabular-nums'>
                {formatDay(work.date)} · {tr(work.customer)}
              </span>
            </span>
            <span className='text-[17px] font-semibold text-neutral-950 tabular-nums'>{formatAmount(work.qty)}</span>
          </li>
        ))}
      </ul>
      <div className='flex flex-wrap items-center gap-3'>
        <Button variant='primary' className='min-h-11' disabled={props.busy || blocked} onClick={props.onPublish}>
          {t('Send to the lines')}
        </Button>
        <Button className='min-h-11' onClick={props.onPrint}>
          <Printer size={16} className='mr-1.5' />
          {t('Print')}
        </Button>
        {blocked && <span className='text-[13px] text-amber-700'>{t('The lines already have these days, so a director confirms the change.')}</span>}
      </div>
    </div>
  )
}

/** The letter Ebox wrote; the person sends it through their own channel and says so. */
function Letter(props: { spaceId: string; order: string; choice: Choice; busy: boolean; act: Act; onDone: () => void }) {
  const { t, i18n } = useTranslation()
  const { spaceId, order, choice } = props
  const [lang, setLang] = useState<'vi' | 'zh' | 'en'>(i18n.language === 'zh' || i18n.language === 'en' ? i18n.language : 'vi')
  const [text, setText] = useState('')
  const [state, setState] = useState<'writing' | 'ready' | 'failed'>('writing')
  const { kind, target } = choice
  useEffect(() => {
    let current = true
    setState('writing')
    productionApi.letter(spaceId, { order, kind, target, lang }).then(
      ({ letter }) => {
        if (!current) return
        setText(letter)
        setState('ready')
      },
      () => current && setState('failed')
    )
    return () => {
      current = false
    }
  }, [spaceId, order, kind, target, lang])
  return (
    <div className='grid gap-4 px-5 pt-4 pb-6'>
      <header className='grid gap-1 pr-8'>
        <h2 className='text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{choice.party || t('Letter')}</h2>
        <p className='text-[13px] text-neutral-500'>{t('Ebox does not send it. Copy it, send it your usual way, then say so here.')}</p>
      </header>
      <Segmented label={t('Language')} value={lang} onChange={setLang} className='justify-self-start' options={[{ value: 'vi', label: 'Tiếng Việt' }, { value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]} />
      <div className='relative'>
        <textarea
          value={state === 'writing' ? '' : text}
          onChange={(event) => setText(event.target.value)}
          aria-label={t('Letter')}
          rows={10}
          placeholder={state === 'failed' ? t('Ebox could not write it just now. Write it here yourself.') : ''}
          className='w-full resize-y rounded-2xl bg-ink/[0.04] p-4 text-[15px] leading-relaxed text-neutral-900 outline-none focus:ring-2 focus:ring-[#0a7cff]/40'
        />
        {state === 'writing' && (
          <span className='absolute top-4 left-4 inline-flex items-center gap-2 text-[14px] text-neutral-500' role='status'>
            <CircleNotch size={16} className='t-spinner animate-spin' />
            {t('Ebox is writing it…')}
          </span>
        )}
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button className='min-h-11' disabled={state === 'writing' || !text} onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success(t('Copied')), () => toast.error(t('Could not copy')))}>
          <Copy size={16} className='mr-1.5' />
          {t('Copy')}
        </Button>
        <Button variant='primary' className='min-h-11' disabled={props.busy || state === 'writing'} onClick={() => void props.act(() => productionApi.choose(spaceId, { order, kind, target, letter: text })).then((done) => done && props.onDone())}>
          {t('I sent it')}
        </Button>
      </div>
    </div>
  )
}

/* ---- A rush order ---- */

function Rush(props: { spaceId: string; view: ProductionView; tr: Names; busy: boolean; act: Act; onDone: () => void }) {
  const { t } = useTranslation()
  const { spaceId, view } = props
  const [item, setItem] = useState<string | null>(view.products.length === 1 ? view.products[0]!.item : null)
  const [qty, setQty] = useState('')
  const [wanted, setWanted] = useState('')
  const [customer, setCustomer] = useState('')
  const [trial, setTrial] = useState<{ input: RushInput; result: RushTrial } | null>(null)
  const [busy, setBusy] = useState(false)
  const [lead, setLead] = useState('')
  // The trial can name parts the page does not show.
  const parts = useTranslatedMap([...new Set(trial?.result.options.flatMap((option) => [...option.buy, ...option.unknown].map((part) => part.name)))])
  const tr: Names = (text) => (parts(text) !== text ? parts(text) : props.tr(text))
  const ready = item !== null && Number(qty) > 0 && wanted !== '' && customer.trim() !== ''
  const run = async (input: RushInput) => {
    setBusy(true)
    try {
      setTrial({ input, result: await productionApi.tryRush(spaceId, input) })
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const unknown = trial?.result.options.flatMap((option) => option.unknown)[0]
  const known = async (days: number) => {
    if (await props.act(() => productionApi.answer(spaceId, `lead:${unknown!.item}`, days))) await run(trial!.input)
  }
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    setTrial(null)
  }
  return (
    <div className='grid gap-5 px-5 pt-4 pb-6'>
      <h2 className='pr-8 text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{t('Can we take a rush order?')}</h2>
      <div className='grid gap-3 [&_label]:grid [&_label]:gap-1.5 [&_label]:text-[13px] [&_label]:text-neutral-500'>
        <Picker label={t('Product')} placeholder={t('Product')} value={item} onChange={change(setItem)} options={view.products.map((product) => ({ value: product.item, label: tr(product.name), hint: product.item }))} className='h-11 w-full' />
        <div className='grid grid-cols-2 gap-3'>
          <label>
            {t('Quantity')}
            <input inputMode='numeric' value={qty} onChange={(event) => change(setQty)(event.target.value.replace(/\D/g, ''))} className={FIELD} />
          </label>
          <label>
            {t('Wanted on')}
            <DateField label={t('Wanted on')} value={wanted} onChange={change(setWanted)} className='h-11 !rounded-xl' />
          </label>
        </div>
        <label>
          {t('Customer')}
          <input value={customer} maxLength={120} onChange={(event) => change(setCustomer)(event.target.value)} className={FIELD} />
        </label>
      </div>
      {!trial && (
        <Button variant='primary' className='min-h-11' disabled={!ready || busy} onClick={() => void run({ item: item!, qty: Number(qty), wanted, customer: customer.trim() })}>
          {busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : t('Work it out')}
        </Button>
      )}
      {trial && unknown && (
        <div className='grid gap-3 rounded-2xl bg-amber-50 p-4'>
          <p className='text-[15px] font-semibold text-neutral-950'>{t('How many working days does it take to buy {{name}}?', { name: tr(unknown.name) })}</p>
          <div className='flex flex-wrap gap-2'>
            {[3, 5, 7].map((days) => (
              <Button key={days} className='min-h-11' disabled={busy || props.busy} onClick={() => void known(days)}>
                {t('{{count}} days', { count: days })}
              </Button>
            ))}
            <input inputMode='numeric' value={lead} aria-label={t('Working days')} onChange={(event) => setLead(event.target.value.replace(/\D/g, ''))} className={`${FIELD} max-w-20 !bg-surface`} />
            <Button variant='primary' className='min-h-11' disabled={!Number(lead) || busy || props.busy} onClick={() => void known(Number(lead))}>
              {t('Save')}
            </Button>
          </div>
        </div>
      )}
      {trial && (
        <div className='grid gap-2.5'>
          {trial.result.options
            .filter((option) => option.finish || !unknown)
            .map((option) => {
              const blocked = option.delayed.length > 0 && !view.rights.direct
              return (
                <Option
                  key={option.turn}
                  suggested={option.recommended}
                  title={!option.finish ? t('It cannot be made') : option.turn === 'first' ? t('Make it first') : t('Make it after the others')}
                  disabled={props.busy || busy || !option.finish || blocked}
                  note={blocked ? t('A director decides this') : undefined}
                  onClick={() => void props.act(() => productionApi.takeRush(spaceId, { ...trial.input, turn: option.turn })).then((done) => done && props.onDone())}
                >
                  <Effects result={option} tr={tr} />
                </Option>
              )
            })}
        </div>
      )}
      <div className='flex items-center gap-3 border-t border-ink/[0.06] pt-4 text-[13px] text-neutral-600'>
        <span className='min-w-0 flex-1'>{t('A rush order may not make a promised order late')}</span>
        <Toggle label={t('A rush order may not make a promised order late')} checked={view.rule === 'yes'} disabled={!view.rights.direct || props.busy} onChange={(on) => void props.act(() => productionApi.rule(spaceId, on)).then((done) => done && setTrial(null))} />
      </div>
    </div>
  )
}

export const LIST_WORDS = { orders: 'Orders', bom: 'Parts lists', stock: 'Stock', incoming: 'Purchases on the way', capacity: 'What each line makes', items: 'Parts and buying times' } as const

/** Before there is a plan: which lists are here and which it still needs. */
function Lists(props: { view: ProductionView; onOpen: () => void; onPick?: () => void }) {
  const { t } = useTranslation()
  return (
    <section className={CARD}>
      <ul className='grid grid-cols-2 gap-2 md:grid-cols-4'>
        {(['orders', 'bom', 'stock', 'incoming'] as const).map((kind) => {
          const list = props.view.lists.find((item) => item.kind === kind)
          return (
            <li key={kind}>
              <button type='button' onClick={list ? props.onOpen : (props.onPick ?? props.onOpen)} className={`t-press grid min-h-24 w-full content-between justify-items-start rounded-2xl p-3.5 text-left ${list ? 'bg-emerald-50' : 'border-2 border-dashed border-ink/[0.1]'}`}>
                {list ? <Check size={18} weight='bold' className='text-emerald-600' /> : <UploadSimple size={18} className='text-neutral-400' />}
                <span>
                  <span className='block text-[14px] font-medium text-neutral-900'>{t(LIST_WORDS[kind])}</span>
                  <span className='block text-[12px] text-neutral-500 tabular-nums'>{list ? t('{{count}} rows', { count: list.count }) : kind === 'incoming' ? t('Optional') : t('Still needed')}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
