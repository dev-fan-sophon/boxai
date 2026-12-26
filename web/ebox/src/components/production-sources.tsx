import { ArrowRight, CircleNotch, Factory, FileXls, Gauge, Plugs, UploadSimple, Warning } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { DeskSystem, System } from '../api-connections'
import { productionApi } from '../api-production'
import type { Connection, ProductionView } from '../api-production'
import { formatTime } from '../format'
import { message } from './box'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'
import { LIST_WORDS } from './production'
import { DeskSystems, systemName, SYSTEMS } from './systems'

/** Where the plan's numbers come from: the systems the desk reads, the lists it holds, and what could not be read in them. */

const named = (item: Connection, t: TFunction) => systemName({ system: item.vendor, name: item.name }, t)

/** The pill beside the headline: where the numbers come from and whether that still works. */
export function sourceOf(view: ProductionView, t: TFunction): { label: string; tone?: string } {
  const systems = [view.connection, view.mes].filter((item) => item !== null)
  const broken = systems.find((item) => item.state === 'active' && item.last_error)
  if (broken) return { label: t('{{system}} needs attention', { system: named(broken, t) }), tone: 'bg-rose-500' }
  if (view.lists.some((list) => list.source.startsWith('demo:'))) return { label: t('Sample factory, not your numbers'), tone: 'bg-violet-500' }
  const paused = systems.find((item) => item.state === 'paused')
  if (paused) return { label: `${named(paused, t)} · ${t('Paused')}`, tone: 'bg-amber-500' }
  if (view.connection) return { label: `${systems.map((item) => named(item, t)).join(' + ')} · ${formatTime(view.connection.last_sync ?? view.connection.connected_at)}`, tone: view.stale ? 'bg-amber-500' : undefined }
  const stock = view.lists.find((list) => list.kind === 'stock')
  return stock ? { label: t('Stock from {{time}}', { time: formatTime(stock.taken_at) }), tone: view.stale ? 'bg-amber-500' : undefined } : { label: t('Your lists'), tone: 'bg-amber-500' }
}

export function ProductionSources(props: { spaceId: string; view: ProductionView; onView: (view: ProductionView) => void; systems: DeskSystem[]; reading: boolean; onPick: () => void; onCenter?: () => void }) {
  const { t } = useTranslation()
  const { spaceId, view, onView, systems } = props
  const { rights } = view
  const [busy, setBusy] = useState<string | null>(null)
  const demo = view.lists.some((list) => list.source.startsWith('demo:'))
  const act = async (name: string, work: () => Promise<ProductionView>) => {
    setBusy(name)
    try {
      onView(await work())
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(null)
    }
  }
  const spin = <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' />
  return (
    <div className='grid gap-6 px-5 pt-4 pb-6'>
      <h2 className='pr-8 text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{t('Where the numbers come from')}</h2>
      {demo && <p className='rounded-2xl bg-violet-50 px-4 py-3 text-[13px] text-violet-900'>{t('This is a made-up factory. It leaves by itself with your first own list or system.')}</p>}

      {systems.length > 0 && (
        <section className='grid gap-3'>
          <DeskSystems systems={systems} onCenter={props.onCenter} />
          <div className='flex flex-wrap gap-2'>
            {rights.plan && (
              <Button size='sm' disabled={busy !== null} onClick={() => void act('sync', () => productionApi.sync(spaceId))}>
                {busy === 'sync' && spin}
                {t('Read it again')}
              </Button>
            )}
            {rights.manage && demo && (
              <>
                {!view.mes && (
                  <Button size='sm' disabled={busy !== null} onClick={() => void act('mes', () => productionApi.sample(spaceId, 'blacklake'))}>
                    {busy === 'mes' ? spin : <Gauge size={14} className='mr-1.5' />}
                    {t('Add a sample MES')}
                  </Button>
                )}
                <Button size='sm' disabled={busy !== null} onClick={() => void act('off', () => productionApi.leave(spaceId, 'erp'))}>
                  {t('Remove the sample factory')}
                </Button>
              </>
            )}
          </div>
        </section>
      )}

      {view.lists.length > 0 && (
        <ul className='grid gap-3'>
          {view.lists.map((list) => {
            const lost = (list.notes.unreadable?.length ?? 0) + (list.notes.skipped?.length ?? 0)
            const system = /^(?:system|demo):(.+)$/.exec(list.source)?.[1] as System | undefined
            return (
              <li key={list.kind} className='flex items-start gap-3 text-[13px]'>
                <span className='grid size-9 shrink-0 place-items-center rounded-lg bg-ink/[0.05] text-neutral-600'>{system ? <Plugs size={18} /> : <FileXls size={18} />}</span>
                <span className='min-w-0 flex-1'>
                  <span className='flex justify-between gap-3 text-[14px] font-medium text-neutral-900'>
                    {t(LIST_WORDS[list.kind])}
                    <span className='font-normal text-neutral-500 tabular-nums'>{t('{{count}} rows', { count: list.count })}</span>
                  </span>
                  <span className='block truncate text-neutral-500'>
                    {system ? t(SYSTEMS[system].label) : list.source} · {formatTime(list.taken_at)}
                  </span>
                  {lost > 0 && (
                    <details className='mt-1 text-amber-700'>
                      <summary className='cursor-pointer'>
                        <Warning size={13} weight='fill' className='mr-1 inline' />
                        {t('{{count}} rows could not be used', { count: lost })}
                      </summary>
                      <ul className='mt-1 grid gap-0.5 text-neutral-600'>
                        {list.notes.unreadable?.map((cell) => (
                          <li key={`${cell.row}:${cell.column}`}>{t('Row {{row}}, {{column}}: “{{text}}”', { row: cell.row, column: cell.column, text: cell.text })}</li>
                        ))}
                        {list.notes.skipped?.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    </details>
                  )}
                  {(list.notes.left_out?.length ?? 0) > 0 && <span className='block truncate text-neutral-500'>{t('Not used: {{columns}}', { columns: list.notes.left_out!.join(', ') })}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {rights.plan && (
        <Button className='min-h-11' disabled={props.reading} onClick={props.onPick}>
          {props.reading ? spin : <UploadSimple size={16} className='mr-1.5' />}
          {t('Bring Excel sheets')}
        </Button>
      )}
      {(!view.connection || view.connection.demo || !view.mes) &&
        (props.onCenter ? (
          <Button className='min-h-11' onClick={props.onCenter}>
            <Plugs size={16} className='mr-1.5' />
            {t('Connect your ERP or MES')}
            <ArrowRight size={14} className='ml-1.5 text-neutral-400' />
          </Button>
        ) : (
          <p className='text-[13px] text-neutral-500'>{t('A team admin can connect your ERP or MES, so nobody brings sheets any more.')}</p>
        ))}
      {rights.manage && view.lists.length === 0 && (
        <Button className='min-h-11' disabled={busy !== null} onClick={() => void act('demo', () => productionApi.sample(spaceId, 'kingdee'))}>
          {busy === 'demo' ? spin : <Factory size={16} className='mr-1.5' />}
          {t('Try it with a sample factory')}
        </Button>
      )}
    </div>
  )
}
