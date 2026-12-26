import { ArrowRight, CaretLeft, Check as Tick, CircleNotch, Desktop, EnvelopeSimple, LockSimple, Plus, Warning } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { connectionsApi } from '../api-connections'
import type { Center, OfferedTool, System, SystemSettings, TeamConnection, TeamMailbox } from '../api-connections'
import { devicesApi } from '../api-devices'
import type { Device } from '../api-devices'
import { formatTime } from '../format'
import { message } from './box'
import { Button } from './button'
import { Check, Picker, Segmented, Toggle } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { Sheet } from './sheet'
import { FAMILY_LOOK, SYSTEM_ERRORS, systemName, systemStatus, SYSTEMS, SystemTile } from './systems'
import type { FieldId } from './systems'
import { TranslatedText } from './translatable'

/**
 * Every system the team has connected, in one place: what needs a hand comes
 * first and large, what works is one quiet line, and what can still be
 * connected waits below. Each system is connected once and given to desks.
 */

const CARD = 'rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'
const FIELD = 'h-11 w-full rounded-xl bg-ink/[0.05] px-3.5 text-[15px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-[#0a7cff]/40'
const TITLE = 'text-[20px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'
const POLL_MS = 30_000

type Act = (work: () => Promise<Center>) => Promise<boolean>
type Open = { kind: 'system'; id: string } | { kind: 'form'; system: System; id?: string }

const OFFERS: { title: string; hint: string; systems: System[] }[] = [
  { title: 'Orders, stock, and purchases', hint: 'ERP', systems: ['kingdee', 'u8', 'sap_b1', 'odoo', 'misa'] },
  { title: 'What the lines really made', hint: 'MES', systems: ['blacklake', 'xinheyun'] },
  { title: 'Anything else that speaks MCP', hint: 'MCP', systems: ['mcp'] },
]

export function ConnectionsPage(props: { onSpace: (id: string) => void; onSettings: () => void }) {
  const { t } = useTranslation()
  const [center, setCenter] = useState<Center | null>(null)
  const [failed, setFailed] = useState('')
  const [open, setOpen] = useState<Open | null>(null)
  const close = useCallback(() => setOpen(null), [])
  useEffect(() => {
    const load = () =>
      void connectionsApi.get().then(
        (next) => {
          setCenter(next)
          setFailed('')
        },
        (error: unknown) => setFailed(message(error))
      )
    load()
    const timer = setInterval(load, POLL_MS)
    return () => clearInterval(timer)
  }, [])
  const act: Act = async (work) => {
    try {
      setCenter(await work())
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    }
  }
  if (!center) {
    return <div className='mx-auto w-full max-w-3xl px-4 pt-4 md:px-6'>{failed ? <p className='text-[13px] text-rose-600'>{t(failed)}</p> : <div className='h-64 animate-pulse rounded-[24px] bg-ink/[0.04]' aria-busy />}</div>
  }
  const broken = center.connections.filter((item) => systemStatus(item, t).bad)
  const fine = center.connections.filter((item) => !broken.includes(item))
  const mail = center.mailboxes.filter((item) => item.address)
  const badMail = mail.filter((item) => item.last_error)
  // A sample is not a connected system, so it is not counted as one.
  const total = center.connections.filter((item) => !item.demo).length + mail.length
  const bad = broken.length + badMail.length
  const shown = open?.kind === 'system' ? center.connections.find((item) => item.id === open.id) : undefined
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl gap-7 px-4 pt-2 pb-12 md:px-6'>
        <header className='box-reveal'>
          <p className='text-[13px] text-neutral-500'>{t('Connections')}</p>
          <h2 className='mt-1 text-[26px] leading-tight font-semibold tracking-[-0.02em] text-balance text-neutral-950 md:text-[30px]'>
            {total === 0 ? t('Connect a system once, use it on every desk') : bad > 0 ? t('{{count}} of {{total}} systems need you', { count: bad, total }) : t('All {{count}} systems answer', { count: total })}
          </h2>
        </header>

        {bad > 0 && (
          <section className='grid gap-3' aria-label={t('Needs attention')}>
            {broken.map((item) => (
              <Broken key={item.id} item={item} act={act} onOpen={() => setOpen({ kind: 'system', id: item.id })} />
            ))}
            {badMail.map((item) => (
              <article key={item.desk.id} className='flex items-center gap-3 rounded-[20px] bg-rose-50 p-4'>
                <MailTile />
                <span className='min-w-0 flex-1'>
                  <span className='block truncate text-[16px] font-semibold text-neutral-950'>{item.address}</span>
                  <span className='block text-[14px] text-rose-800'>{t('The mailbox needs attention')}</span>
                </span>
                <Button onClick={() => props.onSpace(item.desk.id)}>{t('Fix it')}</Button>
              </article>
            ))}
          </section>
        )}

        {(fine.length > 0 || mail.length > badMail.length) && (
          <ul className={`${CARD} box-reveal divide-y divide-ink/[0.06] overflow-hidden`} style={{ ['--i' as string]: 1 }}>
            {fine.map((item) => (
              <Line key={item.id} tile={<SystemTile system={item.system} />} name={systemName(item, t)} dot={systemStatus(item, t).dot} words={systemStatus(item, t).words} desks={item.desks} onClick={() => setOpen({ kind: 'system', id: item.id })} />
            ))}
            {mail
              .filter((item) => !item.last_error)
              .map((item) => (
                <Line key={item.desk.id} tile={<MailTile />} name={item.address!} dot={item.state === 'paused' ? 'bg-amber-500' : 'bg-emerald-500'} words={mailWords(item, t)} desks={[item.desk]} onClick={() => props.onSpace(item.desk.id)} />
              ))}
          </ul>
        )}

        <section className='box-reveal grid gap-5' style={{ ['--i' as string]: 2 }}>
          <h3 className='text-[15px] font-semibold text-neutral-950'>{t('Connect something new')}</h3>
          {!center.key_ready && <p className='rounded-2xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900'>{t('This server cannot keep passwords yet, so only sample systems work here.')}</p>}
          {OFFERS.map((offer) => (
            <div key={offer.hint}>
              <p className='mb-2 text-[13px] text-neutral-500'>
                {t(offer.title)} <span className='text-neutral-400'>{offer.hint}</span>
              </p>
              <div className='flex flex-wrap gap-2'>
                {offer.systems.map((system) => (
                  <NewSystem key={system} label={t(SYSTEMS[system].label)} system={system} disabled={!center.key_ready} onClick={() => setOpen({ kind: 'form', system })} />
                ))}
              </div>
            </div>
          ))}
          {center.mailboxes.some((item) => !item.address) && (
            <div>
              <p className='mb-2 text-[13px] text-neutral-500'>{t('Applications by mail')}</p>
              <div className='flex flex-wrap gap-2'>
                {center.mailboxes
                  .filter((item) => !item.address)
                  .map((item) => (
                    <button key={item.desk.id} type='button' disabled={!center.key_ready} onClick={() => props.onSpace(item.desk.id)} className={OFFER}>
                      <EnvelopeSimple size={16} className='text-sky-600' />
                      <TranslatedText text={item.desk.name} />
                      <Plus size={12} className='text-neutral-400' />
                    </button>
                  ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {shown && (
        <Sheet label={systemName(shown, t)} onClose={close} wide>
          <Detail item={shown} center={center} act={act} onChange={() => setOpen({ kind: 'form', system: shown.system, id: shown.id })} onGone={close} />
        </Sheet>
      )}
      {open?.kind === 'form' && (
        <Sheet label={t(SYSTEMS[open.system].label)} onClose={close} wide>
          <SystemForm
            key={`${open.system}:${open.id ?? ''}`}
            system={open.system}
            current={center.connections.find((item) => item.id === open.id)}
            center={center}
            act={act}
            onBack={open.id ? () => setOpen({ kind: 'system', id: open.id! }) : undefined}
            onDone={close}
            onSettings={props.onSettings}
          />
        </Sheet>
      )}
    </div>
  )
}

const mailWords = (item: TeamMailbox, t: (key: string, values?: Record<string, unknown>) => string) => (item.state === 'paused' ? t('Paused') : item.last_ok ? t('Read {{time}}', { time: formatTime(item.last_ok) }) : t('Connected'))
const OFFER = 't-press inline-flex min-h-11 items-center gap-2 rounded-xl border border-ink/[0.1] bg-surface px-3.5 text-[14px] font-medium text-neutral-900 disabled:opacity-50 [@media(hover:hover)]:enabled:hover:border-[#0a7cff]'

function NewSystem(props: { system: System; label: string; disabled: boolean; onClick: () => void }) {
  const look = FAMILY_LOOK[SYSTEMS[props.system].family]
  return (
    <button type='button' disabled={props.disabled} onClick={props.onClick} className={OFFER}>
      <look.icon size={16} weight='duotone' className={look.tone.split(' ')[1]} />
      {props.label}
      <Plus size={12} className='text-neutral-400' />
    </button>
  )
}

function MailTile() {
  return (
    <span className='grid size-10 shrink-0 place-items-center rounded-xl bg-sky-500/10 text-sky-600'>
      <EnvelopeSimple size={20} weight='duotone' />
    </span>
  )
}

function Line(props: { tile: ReactNode; name: string; dot: string; words: string; desks: { id: string; name: string }[]; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <li>
      <button type='button' onClick={props.onClick} className='t-hover flex w-full items-center gap-3 px-4 py-3 text-left [@media(hover:hover)]:hover:bg-ink/[0.03]'>
        {props.tile}
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[15px] font-medium text-neutral-900'>{props.name}</span>
          <span className='block truncate text-[13px] text-neutral-500'>
            {props.desks.length === 0 ? (
              t('No desk uses it yet')
            ) : (
              <>
                <TranslatedText text={props.desks[0]!.name} />
                {props.desks.length > 1 && ` +${props.desks.length - 1}`}
              </>
            )}
          </span>
        </span>
        <span className='flex shrink-0 items-center gap-1.5 text-[13px] text-neutral-500 tabular-nums'>
          <span className={`size-2 rounded-full ${props.dot}`} />
          {props.words}
        </span>
      </button>
    </li>
  )
}

function Broken(props: { item: TeamConnection; act: Act; onOpen: () => void }) {
  const { t } = useTranslation()
  const { item } = props
  const [busy, setBusy] = useState(false)
  return (
    <article className='grid items-center gap-4 rounded-[20px] bg-rose-50 p-5 md:grid-cols-[minmax(0,1fr)_auto]'>
      <div className='flex min-w-0 gap-3'>
        <SystemTile system={item.system} />
        <div className='min-w-0'>
          <h3 className='truncate text-[17px] font-semibold text-neutral-950'>{systemName(item, t)}</h3>
          <p className='mt-0.5 text-[14px] leading-snug text-rose-800'>{t(SYSTEM_ERRORS[item.last_error!])}</p>
          <p className='mt-1 text-[13px] text-neutral-500'>{item.last_ok ? t('Last answer {{time}}', { time: formatTime(item.last_ok) }) : t('It has not answered yet')}</p>
        </div>
      </div>
      <div className='flex gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1'>
        <Button
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void props.act(() => connectionsApi.check(item.id)).finally(() => setBusy(false))
          }}
        >
          {busy && <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' />}
          {t('Try again')}
        </Button>
        <Button variant='primary' onClick={props.onOpen}>
          {t('Fix it')}
        </Button>
      </div>
    </article>
  )
}

function DeskChoice(props: { center: Center; system: System; chosen: string[]; onChange: (desks: string[]) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const desks = props.center.desks.filter((desk) => props.system === 'mcp' || desk.production)
  if (desks.length === 0) return <p className='text-[13px] text-neutral-500'>{t('Create the desk “Planning and materials” first, then give it this system.')}</p>
  return (
    <div className='grid gap-3'>
      {desks.map((desk) => (
        <Check key={desk.id} checked={props.chosen.includes(desk.id)} disabled={props.disabled} onChange={(on) => props.onChange(on ? [...props.chosen, desk.id] : props.chosen.filter((id) => id !== desk.id))}>
          <TranslatedText text={desk.name} />
        </Check>
      ))}
    </div>
  )
}

function Detail(props: { item: TeamConnection; center: Center; act: Act; onChange: () => void; onGone: () => void }) {
  const { t } = useTranslation()
  const { item } = props
  const [busy, setBusy] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [org, setOrg] = useState<string | null>(null)
  const status = systemStatus(item, t)
  const run = async (name: string, work: () => Promise<Center>) => {
    setBusy(name)
    const done = await props.act(work)
    setBusy(null)
    return done
  }
  const spin = <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' />
  return (
    <div className='grid gap-6 px-5 pt-4 pb-6'>
      <header className='flex items-center gap-3 pr-8'>
        <SystemTile system={item.system} />
        <div className='min-w-0'>
          <h2 className={`${TITLE} truncate`}>{systemName(item, t)}</h2>
          <p className='flex items-center gap-1.5 text-[13px] text-neutral-500'>
            <span className={`size-2 rounded-full ${status.dot}`} />
            {status.words}
          </p>
        </div>
      </header>
      {status.bad && (
        <p className='flex gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-[14px] text-rose-800'>
          <Warning size={18} weight='fill' className='mt-0.5 shrink-0' />
          {t(SYSTEM_ERRORS[item.last_error!])}
        </p>
      )}
      <div className='flex flex-wrap gap-2'>
        {!item.demo && (
          <Button variant={status.bad ? 'primary' : 'secondary'} onClick={props.onChange}>
            {status.bad ? t('Check the settings') : t('Change')}
          </Button>
        )}
        {item.state === 'active' && (
          <Button disabled={busy !== null} onClick={() => void run('check', () => connectionsApi.check(item.id))}>
            {busy === 'check' && spin}
            {t('Read it again')}
          </Button>
        )}
        {!item.demo && (
          <Button disabled={busy !== null} onClick={() => void run('pause', () => connectionsApi.pause(item.id, item.state === 'active'))}>
            {item.state === 'active' ? t('Pause') : t('Resume')}
          </Button>
        )}
      </div>
      {item.computer && (
        <p className='flex items-center gap-2 text-[13px] text-neutral-600'>
          <Desktop size={16} className='shrink-0' />
          {item.computer.name ? t('Read through the computer {{name}}', { name: item.computer.name }) : t('Its computer is no longer paired')}
          <span className={`size-2 rounded-full ${item.computer.online ? 'bg-emerald-500' : 'bg-neutral-300'}`} />
        </p>
      )}
      <section className='grid gap-3'>
        <h3 className='text-[14px] font-semibold text-neutral-900'>{t('Desks that use it')}</h3>
        <DeskChoice center={props.center} system={item.system} chosen={item.desks.map((desk) => desk.id)} disabled={busy !== null || item.demo} onChange={(desks) => void run('desks', () => connectionsApi.desks(item.id, desks))} />
      </section>
      {item.can_write && (
        <section className='grid gap-3 rounded-2xl bg-ink/[0.04] p-4'>
          <div className='flex items-center gap-3'>
            <span className='min-w-0 flex-1'>
              <span className='block text-[14px] font-medium text-neutral-900'>{t('Planners may send purchase requests to it')}</span>
              <span className='block text-[13px] text-neutral-500'>{t('Each one is confirmed by a person and arrives as a draft for your buyer.')}</span>
            </span>
            <Toggle
              label={t('Planners may send purchase requests to it')}
              checked={item.writes !== null || org !== null}
              disabled={busy !== null}
              onChange={(on) => {
                if (on && item.system === 'kingdee') return setOrg('')
                setOrg(null)
                if (on || item.writes) void run('writes', () => connectionsApi.writes(item.id, on))
              }}
            />
          </div>
          {org !== null && item.writes === null && (
            <form
              className='flex gap-2'
              onSubmit={(event) => {
                event.preventDefault()
                void run('writes', () => connectionsApi.writes(item.id, true, org)).then((done) => done && setOrg(null))
              }}
            >
              <input autoFocus required value={org} aria-label={t('Number of the organisation that buys')} placeholder={t('Number of the organisation that buys')} onChange={(event) => setOrg(event.target.value)} className={`${FIELD} !bg-surface`} />
              <Button type='submit' variant='primary' className='min-h-11' disabled={busy !== null}>
                {t('Save')}
              </Button>
            </form>
          )}
        </section>
      )}
      <div className='flex flex-wrap items-center gap-3 border-t border-ink/[0.06] pt-4 text-[13px]'>
        {sure ? (
          <>
            <span className='min-w-0 flex-1 basis-52 text-neutral-600'>{t('Desks keep what they have read, but get nothing new.')}</span>
            <Button disabled={busy !== null} onClick={() => setSure(false)}>
              {t('Cancel')}
            </Button>
            <Button className='!text-rose-600' disabled={busy !== null} onClick={() => void run('remove', () => connectionsApi.remove(item.id)).then((done) => done && props.onGone())}>
              {t('Remove')}
            </Button>
          </>
        ) : (
          <button type='button' onClick={() => setSure(true)} className='min-h-9 font-medium text-rose-600'>
            {t('Remove this connection')}
          </button>
        )}
      </div>
    </div>
  )
}

function SystemForm(props: { system: System; current?: TeamConnection; center: Center; act: Act; onBack?: () => void; onDone: () => void; onSettings: () => void }) {
  const { t } = useTranslation()
  const { system, current } = props
  const info = SYSTEMS[system]
  const [name, setName] = useState(current?.name ?? '')
  const [values, setValues] = useState<Partial<Record<FieldId, string>>>(() => settingsOf(current?.settings))
  const [via, setVia] = useState<string | null>(current?.settings.via ?? null)
  const [inside, setInside] = useState(Boolean(current?.settings.via))
  const [devices, setDevices] = useState<Device[] | null>(null)
  const candidates = props.center.desks.filter((desk) => system === 'mcp' || desk.production)
  const [desks, setDesks] = useState<string[]>(current?.desks.map((desk) => desk.id) ?? (candidates.length === 1 && system !== 'mcp' ? [candidates[0]!.id] : []))
  const [offered, setOffered] = useState<OfferedTool[] | null>(null)
  const [tools, setTools] = useState<string[]>(current?.settings.tools ?? [])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!inside) return
    devicesApi.list().then(
      (list) => {
        setDevices(list)
        setVia((chosen) => chosen ?? list.find((device) => device.online)?.id ?? null)
      },
      () => setDevices([])
    )
  }, [inside])
  const set = (id: FieldId) => (value: string) => {
    setValues({ ...values, [id]: value })
    if (system === 'mcp') setOffered(null)
  }
  const secret = values.secret ?? ''
  const fields = system === 'mcp' ? [{ id: 'url' as const, label: 'Server address', example: 'https://mcp.example.com/mcp' }, { id: 'secret' as const, label: 'API key', optional: true }] : info.fields
  const looking = system === 'mcp' && offered === null
  const submit = async () => {
    setBusy(true)
    if (looking) {
      try {
        const { tools: found } = await connectionsApi.tools({ url: values.url ?? '', secret, id: current?.id })
        setOffered(found)
        // What was picked before stays; at first, everything that says it only reads.
        setTools(current ? found.filter((tool) => tool.access !== 'changes' && tools.includes(tool.name)).map((tool) => tool.name) : found.filter((tool) => tool.access === 'reads').slice(0, 20).map((tool) => tool.name))
      } catch (error) {
        toast.error(t(message(error)))
      }
      return setBusy(false)
    }
    const { secret: _secret, ...rest } = values
    const done = await props.act(() => connectionsApi.save({ system, id: current?.id, name, secret, desks, ...rest, ...(inside && via ? { via } : {}), ...(system === 'mcp' ? { tools } : {}) }))
    setBusy(false)
    if (done) props.onDone()
  }
  const chosen = devices?.find((device) => device.id === via)
  // The computer may be a colleague's: then its name comes from the connection.
  const computer = chosen?.name ?? (via && via === current?.settings.via ? current.computer?.name : undefined)
  return (
    <form
      className='grid gap-6 px-5 pt-4 pb-6'
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <header className='flex items-center gap-1 pr-8'>
        {props.onBack && (
          <button type='button' aria-label={t('Back')} onClick={props.onBack} className='t-press t-press--icon -ml-2 flex size-10 items-center justify-center rounded-full text-neutral-600 hover:bg-ink/[0.05]'>
            <CaretLeft size={18} />
          </button>
        )}
        <h2 className={TITLE}>{t(info.label)}</h2>
      </header>
      <p className='-mt-3 flex items-start gap-2 text-[13px] text-neutral-500'>
        <LockSimple size={16} className='mt-0.5 shrink-0' />
        {system === 'mcp' ? t('You choose which of its tools Ebox may use. Tools that change things stay off.') : t('Ask the system’s administrator for an account that can only read.')}
      </p>

      {info.onSite && (
        <div className='grid gap-3'>
          <Segmented
            label={t('Where does it run?')}
            value={inside ? 'inside' : 'internet'}
            onChange={(value) => setInside(value === 'inside')}
            className='justify-self-start'
            options={[
              { value: 'internet', label: t('On the internet') },
              { value: 'inside', label: t('Inside the company') },
            ]}
          />
          {inside && (
            <div className='grid gap-3 rounded-2xl bg-ink/[0.04] p-4 text-[13px] text-neutral-600'>
              <p>{t('A computer in the company reaches it and passes the lists on. Keep that computer on.')}</p>
              {devices === null ? (
                <div className='h-11 animate-pulse rounded-xl bg-ink/[0.05]' />
              ) : devices.length === 0 && !computer ? (
                <Button className='min-h-11 justify-self-start' onClick={props.onSettings}>
                  <Desktop size={16} className='mr-1.5' />
                  {t('Pair this computer first')}
                </Button>
              ) : (
                <Picker
                  label={t('Computer')}
                  placeholder={computer ?? t('Choose the computer')}
                  value={chosen ? via : null}
                  onChange={setVia}
                  options={devices.map((device) => ({ value: device.id, label: device.name, hint: device.online ? t('Online') : t('Offline') }))}
                  className='h-11 w-full !bg-surface'
                />
              )}
            </div>
          )}
        </div>
      )}

      <div className='grid gap-3'>
        {fields.map((field) => {
          const kept = field.id === 'secret' && current !== undefined
          return (
            <label key={field.id} className='grid gap-1.5 text-[13px] text-neutral-500'>
              <span>
                {t(field.label)}
                {field.optional && ` (${t('Optional')})`}
              </span>
              <input
                type={field.id === 'secret' ? 'password' : 'text'}
                autoComplete='off'
                spellCheck={false}
                required={!field.optional && !kept}
                placeholder={kept ? t('Saved. Type only to change it.') : field.id === 'url' && inside ? 'http://192.168.1.10/K3Cloud' : field.example}
                value={values[field.id] ?? ''}
                onChange={(event) => set(field.id)(event.target.value)}
                className={FIELD}
              />
            </label>
          )
        })}
        <label className='grid gap-1.5 text-[13px] text-neutral-500'>
          <span>
            {t('What your team calls it')}
            {system !== 'mcp' && ` (${t('Optional')})`}
          </span>
          <input value={name} maxLength={60} required={system === 'mcp'} onChange={(event) => setName(event.target.value)} className={FIELD} />
        </label>
      </div>

      {offered && (
        <section className='grid gap-3'>
          <h3 className='text-[14px] font-semibold text-neutral-900'>{t('What may Ebox use?')}</h3>
          {offered.length === 0 && <p className='text-[13px] text-neutral-500'>{t('This server offers no tools.')}</p>}
          {offered.map((tool) => (
            <Check key={tool.name} disabled={tool.access === 'changes'} checked={tools.includes(tool.name)} onChange={(on) => setTools(on ? [...tools, tool.name] : tools.filter((other) => other !== tool.name))}>
              <span className='min-w-0'>
                <span className='block font-medium [overflow-wrap:anywhere] text-neutral-900'>{tool.name}</span>
                <span className='line-clamp-2 text-neutral-500'>{tool.access === 'changes' ? t('It changes things there, so it stays off.') : <TranslatedText text={tool.description} />}</span>
                {tool.access === 'unsaid' && <span className='block text-amber-700'>{t('The server does not say whether it only reads.')}</span>}
              </span>
            </Check>
          ))}
        </section>
      )}

      {!looking && (
        <section className='grid gap-3'>
          <h3 className='text-[14px] font-semibold text-neutral-900'>{t('Desks that use it')}</h3>
          <DeskChoice center={props.center} system={system} chosen={desks} onChange={setDesks} />
        </section>
      )}

      {busy && inside && computer && (
        <p role='status' className='flex items-start gap-2 rounded-2xl bg-[#0a7cff]/10 px-4 py-3 text-[14px] text-neutral-900'>
          <Desktop size={18} className='mt-0.5 shrink-0 text-[#0a7cff]' />
          {t('Now go to {{name}}: BoxAI Connect asks there whether Ebox may read this address.', { name: computer })}
        </p>
      )}
      <Button type='submit' variant='primary' className='min-h-11' disabled={busy || (inside && !via) || (offered !== null && tools.length === 0)}>
        {busy ? <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' /> : looking ? <ArrowRight size={16} className='mr-1.5' /> : <Tick size={16} className='mr-1.5' />}
        {busy ? (looking ? t('Asking the server…') : t('Reading the system once…')) : looking ? t('See what it offers') : t('Connect')}
      </Button>
    </form>
  )
}

function settingsOf(settings: SystemSettings | undefined): Partial<Record<FieldId, string>> {
  const { url, account, user, app, source } = settings ?? {}
  return { url, account, user, app, source }
}
