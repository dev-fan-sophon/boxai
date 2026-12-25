import { CaretLeft, CircleNotch, Factory, FileXls, LockSimple, Plugs, UploadSimple, Warning } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { productionApi } from '../api-production'
import type { Connection, ProductionView, Vendor } from '../api-production'
import { formatTime } from '../format'
import { message } from './box'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'
import { LIST_WORDS } from './production'

/** Where the plan's numbers come from: the lists it holds, what could not be read in them, and the link to the factory's ERP. */

const VENDORS: { id: Vendor; label: string }[] = [
  { id: 'kingdee', label: 'Kingdee Cloud' },
  { id: 'u8', label: 'Yonyou U8' },
]
const vendorName = (vendor: Vendor) => VENDORS.find((item) => item.id === vendor)!.label

type FieldId = 'url' | 'account' | 'user' | 'app' | 'secret' | 'source'
const FIELDS: Record<Vendor, { id: FieldId; label: string; example?: string; optional?: boolean }[]> = {
  kingdee: [
    { id: 'url', label: 'System address', example: 'https://erp.example.com/K3Cloud' },
    { id: 'account', label: 'Data centre ID' },
    { id: 'user', label: 'User name' },
    { id: 'app', label: 'App ID' },
    { id: 'secret', label: 'App secret' },
  ],
  u8: [
    { id: 'user', label: 'Caller ID (from_account)' },
    { id: 'account', label: 'Provider ID (to_account)' },
    { id: 'app', label: 'App key' },
    { id: 'secret', label: 'App secret' },
    { id: 'source', label: 'Data source number', optional: true },
  ],
}
const ERRORS: Record<NonNullable<Connection['last_error']>, string> = {
  auth: 'The system refused the account. Check it with the system’s administrator.',
  address: 'The system’s address did not answer. It must be reachable from the internet.',
  connect: 'The system cannot be reached right now. Ebox keeps trying.',
  rights: 'The account may not read every list the plan needs.',
  failed: 'The last reading failed. Ebox keeps trying.',
}

/** The pill beside the headline: where the numbers come from and whether that still works. */
export function sourceOf(view: ProductionView, t: TFunction): { label: string; tone?: string } {
  const { connection } = view
  if (view.lists.some((list) => list.source.startsWith('demo:'))) return { label: t('Sample factory, not your numbers'), tone: 'bg-violet-500' }
  if (connection?.last_error) return { label: t('{{system}} needs attention', { system: t(vendorName(connection.vendor)) }), tone: 'bg-rose-500' }
  if (connection) return { label: `${t(vendorName(connection.vendor))} · ${formatTime(connection.last_sync ?? connection.connected_at)}`, tone: view.stale ? 'bg-amber-500' : undefined }
  const stock = view.lists.find((list) => list.kind === 'stock')
  return stock ? { label: t('Stock from {{time}}', { time: formatTime(stock.taken_at) }), tone: view.stale ? 'bg-amber-500' : undefined } : { label: t('Your lists'), tone: 'bg-amber-500' }
}

export function ProductionSources(props: { spaceId: string; view: ProductionView; onView: (view: ProductionView) => void; reading: boolean; onPick: () => void }) {
  const { t } = useTranslation()
  const { spaceId, view, onView } = props
  const { connection, rights } = view
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [values, setValues] = useState<Partial<Record<FieldId, string>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const demo = view.lists.some((list) => list.source.startsWith('demo:'))
  const act = async (name: string, work: () => Promise<ProductionView>) => {
    setBusy(name)
    try {
      onView(await work())
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    } finally {
      setBusy(null)
    }
  }
  const pick = (id: Vendor) => {
    setVendor(id)
    setValues(connection?.vendor === id && connection.settings ? { ...connection.settings } : {})
  }
  const spin = <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' />

  if (vendor) {
    const fields = FIELDS[vendor]
    const again = connection?.vendor === vendor && !connection.demo
    return (
      <form
        className='grid gap-5 px-5 pt-4 pb-6'
        onSubmit={(event) => {
          event.preventDefault()
          void act('connect', () => productionApi.connect(spaceId, { vendor, ...values })).then((done) => done && setVendor(null))
        }}
      >
        <header className='flex items-center gap-1 pr-8'>
          <button type='button' aria-label={t('Back')} onClick={() => setVendor(null)} className='t-press t-press--icon -ml-2 flex size-10 items-center justify-center rounded-full text-neutral-600 hover:bg-ink/[0.05]'>
            <CaretLeft size={18} />
          </button>
          <h2 className='text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{t(vendorName(vendor))}</h2>
        </header>
        <p className='flex items-start gap-2 text-[13px] text-neutral-500'>
          <LockSimple size={16} className='mt-0.5 shrink-0' />
          {t('Ask the system’s administrator for a read-only account. Ebox only reads and never changes anything there.')}
        </p>
        <div className='grid gap-3'>
          {fields.map((field) => (
            <label key={field.id} className='grid gap-1.5 text-[13px] text-neutral-500'>
              <span>
                {t(field.label)}
                {field.optional && ` (${t('Optional')})`}
              </span>
              <input
                type={field.id === 'secret' ? 'password' : 'text'}
                autoComplete='off'
                spellCheck={false}
                required={!field.optional && !(field.id === 'secret' && again)}
                placeholder={field.id === 'secret' && again ? t('Saved. Type only to change it.') : field.example}
                value={values[field.id] ?? ''}
                onChange={(event) => setValues({ ...values, [field.id]: event.target.value })}
                className='h-11 w-full rounded-xl bg-ink/[0.05] px-3.5 text-[15px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-[#0a7cff]/40'
              />
            </label>
          ))}
        </div>
        <Button type='submit' variant='primary' className='min-h-11' disabled={busy !== null}>
          {busy === 'connect' && spin}
          {busy === 'connect' ? t('Reading the system once…') : t('Connect')}
        </Button>
        <Button className='min-h-11' disabled={busy !== null || (view.lists.length > 0 && !demo)} onClick={() => void act('demo', () => productionApi.connect(spaceId, { vendor, demo: true })).then((done) => done && setVendor(null))}>
          {busy === 'demo' ? spin : <Factory size={16} className='mr-1.5' />}
          {t('Try it with a sample factory')}
        </Button>
        {view.lists.length > 0 && !demo && <p className='text-[12px] text-neutral-500'>{t('The sample factory is only for a desk without lists of its own.')}</p>}
      </form>
    )
  }

  return (
    <div className='grid gap-6 px-5 pt-4 pb-6'>
      <h2 className='pr-8 text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>{t('Where the numbers come from')}</h2>
      {demo && <p className='rounded-2xl bg-violet-50 px-4 py-3 text-[13px] text-violet-900'>{t('This is a made-up factory. It leaves by itself with your first own list or system.')}</p>}

      {view.lists.length > 0 && (
        <ul className='grid gap-3'>
          {view.lists.map((list) => {
            const lost = (list.notes.unreadable?.length ?? 0) + (list.notes.skipped?.length ?? 0)
            const system = /^(system|demo):/.test(list.source)
            return (
              <li key={list.kind} className='flex items-start gap-3 text-[13px]'>
                <span className='grid size-9 shrink-0 place-items-center rounded-lg bg-ink/[0.05] text-neutral-600'>{system ? <Plugs size={18} /> : <FileXls size={18} />}</span>
                <span className='min-w-0 flex-1'>
                  <span className='flex justify-between gap-3 text-[14px] font-medium text-neutral-900'>
                    {t(LIST_WORDS[list.kind])}
                    <span className='font-normal text-neutral-500 tabular-nums'>{t('{{count}} rows', { count: list.count })}</span>
                  </span>
                  <span className='block truncate text-neutral-500'>
                    {system ? t(vendorName(list.source.split(':')[1] as Vendor)) : list.source} · {formatTime(list.taken_at)}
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

      {connection && !connection.demo && (
        <section className='grid gap-3 rounded-2xl bg-ink/[0.04] p-4 text-[13px]'>
          <p className='flex items-center gap-2 text-[14px] font-medium text-neutral-900'>
            <span className={`size-2 rounded-full ${connection.last_error ? 'bg-rose-500' : 'bg-emerald-500'}`} />
            {t(vendorName(connection.vendor))}
          </p>
          <p className={connection.last_error ? 'text-rose-700' : 'text-neutral-500'}>{connection.last_error ? t(ERRORS[connection.last_error]) : t('Read every 15 minutes, last {{time}}', { time: formatTime(connection.last_sync ?? connection.connected_at) })}</p>
          <div className='flex flex-wrap gap-2'>
            {rights.plan && (
              <Button size='sm' disabled={busy !== null} onClick={() => void act('sync', () => productionApi.sync(spaceId))}>
                {busy === 'sync' && spin}
                {t('Read it again')}
              </Button>
            )}
            {rights.manage && (
              <>
                <Button size='sm' onClick={() => pick(connection.vendor)}>
                  {t('Change')}
                </Button>
                <Button size='sm' disabled={busy !== null} onClick={() => void act('off', () => productionApi.disconnect(spaceId))}>
                  {t('Disconnect')}
                </Button>
              </>
            )}
          </div>
        </section>
      )}

      {rights.manage && (!connection || connection.demo) && (
        <section>
          <h3 className='text-[14px] font-semibold text-neutral-900'>{t('Or connect the factory’s system')}</h3>
          <div className='mt-3 grid grid-cols-2 gap-2.5'>
            {VENDORS.map((item) => (
              <button key={item.id} type='button' onClick={() => pick(item.id)} className='t-press grid min-h-20 content-between justify-items-start rounded-2xl border border-ink/[0.1] p-3.5 text-left text-[14px] font-medium text-neutral-900 [@media(hover:hover)]:hover:border-[#0a7cff]'>
                <Plugs size={18} className='text-neutral-500' />
                {t(item.label)}
              </button>
            ))}
          </div>
        </section>
      )}
      {connection?.demo && rights.manage && (
        <Button disabled={busy !== null} onClick={() => void act('off', () => productionApi.disconnect(spaceId))}>
          {t('Remove the sample factory')}
        </Button>
      )}
    </div>
  )
}
