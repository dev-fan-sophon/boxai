import { Desktop, Stop } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { devicesApi, pairingLink, stepScreenshotUrl } from '../api-devices'
import type { ComputerStep, Device, Pairing } from '../api-devices'
import { Button } from './button'
import { Group, Row } from './controls'

/** Ebox's codes are typed into another screen: shown in two groups of four. */
const grouped = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`

function OnlineDot({ online }: { online: boolean }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${online ? 'bg-emerald-500' : 'bg-neutral-300'}`} />
}

/** Settings › Computers: pair BoxAI Connect, see which computers are online, rename or remove them. */
export function DevicesCard() {
  const { t, i18n } = useTranslation()
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [removing, setRemoving] = useState('')
  const [now, setNow] = useState(Date.now())
  const known = useRef<Device[] | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await devicesApi.list()
      const before = known.current
      known.current = list
      // A computer that joined while the code was shown ends the pairing.
      if (before && list.some((device) => !before.some((old) => old.id === device.id))) setPairing(null)
      setDevices(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void load()
    // Faster while a code waits for Connect, so the new computer shows at once.
    const timer = setInterval(() => {
      setNow(Date.now())
      void load()
    }, pairing ? 3_000 : 20_000)
    return () => clearInterval(timer)
  }, [load, pairing])

  const expired = pairing !== null && pairing.expires_at <= now
  const minutes = pairing ? Math.max(0, Math.ceil((pairing.expires_at - now) / 60_000)) : 0

  const startPairing = async () => {
    setError('')
    setCopied(false)
    try {
      setPairing(await devicesApi.pair())
      setNow(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const act = async (action: () => Promise<unknown>) => {
    setError('')
    try {
      await action()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const lastSeen = (device: Device) =>
    device.online
      ? t('Online')
      : device.last_seen
        ? t('Last seen {{time}}', { time: new Date(device.last_seen).toLocaleString(i18n.language) })
        : t('Offline')

  return (
    <Group
      title={t('Computers')}
      description={t('BoxAI Connect lets Ebox use a browser on your computer while you watch. You approve every step that submits, pays, sends, deletes or moves files, and you can stop it at any time.')}
    >
      {pairing && !expired ? (
        <Row
          stack
          icon={<Desktop size={16} />}
          label={t('Enter this code in BoxAI Connect')}
          hint={t('In BoxAI Connect, open Account › Computer control. The code works once, for {{minutes}} more minutes.', { minutes })}
        >
          <div className='flex flex-wrap items-center gap-3'>
            <output aria-label={t('Pairing code')} className='rounded-xl bg-ink/[0.05] px-4 py-2 font-mono text-[28px] font-semibold tracking-[0.18em] text-neutral-900 tabular-nums select-all'>
              {grouped(pairing.code)}
            </output>
            <Button
              size='sm'
              onClick={async () => {
                await navigator.clipboard.writeText(pairing.code).catch(() => undefined)
                setCopied(true)
              }}
            >
              {copied ? t('Copied') : t('Copy code')}
            </Button>
            <a className='text-[13px] font-medium text-[#0a7cff] hover:underline' href={pairingLink(pairing.code)}>
              {t('Open in BoxAI Connect')}
            </a>
            <Button size='sm' onClick={() => setPairing(null)}>
              {t('Cancel')}
            </Button>
          </div>
        </Row>
      ) : (
        <Row stack='phone' icon={<Desktop size={16} />} label={t('Connect this computer')} hint={expired ? t('The code expired. Make a new one.') : t('Install BoxAI Connect, then pair it with a one-time code.')}>
          <Button size='sm' variant='primary' onClick={startPairing}>
            {t('Connect this computer')}
          </Button>
        </Row>
      )}
      {devices?.map((device) => (
        <Row
          stack='phone'
          key={device.id}
          label={device.name}
          hint={
            <span className='inline-flex items-center gap-1.5'>
              <OnlineDot online={device.online} />
              {device.platform} · {lastSeen(device)}
            </span>
          }
        >
          {renaming?.id === device.id ? (
            <form
              className='flex items-center gap-2'
              onSubmit={(event) => {
                event.preventDefault()
                const name = renaming.name.trim()
                if (name) void act(() => devicesApi.rename(device.id, name)).then(() => setRenaming(null))
              }}
            >
              <input
                autoFocus
                aria-label={t('Computer name')}
                value={renaming.name}
                maxLength={80}
                onChange={(event) => setRenaming({ id: device.id, name: event.target.value })}
                className='h-8 w-44 rounded-lg border border-ink/[0.1] bg-surface px-2.5 text-[13px] outline-none focus:border-[#0a7cff]'
              />
              <Button size='sm' type='submit' variant='primary'>
                {t('Save')}
              </Button>
              <Button size='sm' onClick={() => setRenaming(null)}>
                {t('Cancel')}
              </Button>
            </form>
          ) : removing === device.id ? (
            <div className='flex items-center gap-2'>
              <span className='text-[12px] text-neutral-500'>{t('Ebox can no longer use it.')}</span>
              <Button size='sm' onClick={() => void act(() => devicesApi.revoke(device.id)).then(() => setRemoving(''))}>
                {t('Remove')}
              </Button>
              <Button size='sm' onClick={() => setRemoving('')}>
                {t('Cancel')}
              </Button>
            </div>
          ) : (
            <div className='flex items-center gap-2'>
              <Button size='sm' onClick={() => setRenaming({ id: device.id, name: device.name })}>
                {t('Rename')}
              </Button>
              <Button size='sm' onClick={() => setRemoving(device.id)}>
                {t('Remove')}
              </Button>
            </div>
          )}
        </Row>
      ))}
      {devices && devices.length > 0 && (
        <Row label={t('Stop computer use')} hint={t('Ends every step running or waiting on your computers now.')}>
          <Button size='sm' onClick={() => void act(() => devicesApi.stop())}>
            {t('Stop')}
          </Button>
        </Row>
      )}
      {error && <p role='alert' className='px-4 py-2.5 text-[12px] text-red-600'>{t(error)}</p>}
    </Group>
  )
}

const STATUS_STYLE: Record<ComputerStep['status'], string> = {
  queued: 'text-neutral-500',
  sent: 'text-[#0a7cff]',
  done: 'text-emerald-600',
  error: 'text-red-600',
  denied: 'text-amber-600',
  stopped: 'text-neutral-500',
}

/** The step's main argument, in one line. */
function stepDetail(step: ComputerStep): string {
  const args = step.args
  for (const key of ['url', 'text', 'selector', 'key'] as const) {
    if (typeof args[key] === 'string' && args[key]) return String(args[key])
  }
  if (typeof args.x === 'number' && typeof args.y === 'number') return `(${args.x}, ${args.y})`
  return ''
}

/** What the agent did on the person's computer in this conversation, with screenshots, and a Stop. */
export function ComputerTrail({ threadId }: { threadId: string }) {
  const { t, i18n } = useTranslation()
  const [steps, setSteps] = useState<ComputerStep[]>([])
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState(false)

  const load = useCallback(async () => {
    try {
      setSteps(await devicesApi.steps(threadId))
    } catch {
      setSteps([])
    }
  }, [threadId])

  const running = steps.some((step) => step.status === 'queued' || step.status === 'sent')
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), running ? 2_000 : 10_000)
    return () => clearInterval(timer)
  }, [load, running])

  if (steps.length === 0) return null

  const statusLabel: Record<ComputerStep['status'], string> = {
    queued: t('Waiting'),
    sent: t('Running'),
    done: t('Done'),
    error: t('Failed'),
    denied: t('Not allowed'),
    stopped: t('Stopped'),
  }

  const shown = open ? steps : steps.slice(-3)
  return (
    <section aria-label={t('On your computer')} className='rounded-2xl border border-ink/[0.06] bg-surface px-4 py-3 text-[13px]'>
      <div className='flex items-center gap-2'>
        <Desktop size={16} className='text-neutral-500' />
        <h3 className='flex-1 font-semibold text-neutral-900'>{t('On your computer')}</h3>
        {running && (
          <Button
            size='sm'
            disabled={stopping}
            onClick={async () => {
              setStopping(true)
              await devicesApi.stop(threadId).catch(() => undefined)
              setStopping(false)
              void load()
            }}
          >
            <Stop size={14} weight='fill' className='mr-1.5' />
            {t('Stop')}
          </Button>
        )}
        {steps.length > 3 && (
          <button type='button' className='text-[12px] font-medium text-[#0a7cff] hover:underline' onClick={() => setOpen(!open)}>
            {open ? t('Show fewer') : t('Show all {{count}} steps', { count: steps.length })}
          </button>
        )}
      </div>
      <ol className='mt-2 space-y-2'>
        {shown.map((step) => (
          <li key={step.id} className='flex gap-3'>
            {step.screenshot ? (
              <a href={stepScreenshotUrl(step.id)} target='_blank' rel='noreferrer' className='shrink-0'>
                <img src={stepScreenshotUrl(step.id)} alt={t('Screenshot after this step')} loading='lazy' className='h-14 w-24 rounded-lg border border-ink/[0.08] object-cover object-top' />
              </a>
            ) : (
              <span className='h-14 w-24 shrink-0 rounded-lg bg-ink/[0.04]' />
            )}
            <div className='min-w-0 flex-1'>
              <div className='flex items-baseline gap-2'>
                <span className='font-medium text-neutral-900'>{step.action}</span>
                <span className={`text-[12px] ${STATUS_STYLE[step.status]}`}>{statusLabel[step.status]}</span>
                <time className='ml-auto shrink-0 text-[11px] text-neutral-400 tabular-nums'>{new Date(step.created_at).toLocaleTimeString(i18n.language)}</time>
              </div>
              {typeof step.args.step === 'string' && <p className='text-neutral-700'>{step.args.step}</p>}
              {stepDetail(step) && <p className='truncate text-[12px] text-neutral-500'>{stepDetail(step)}</p>}
              {step.error && <p className='text-[12px] text-red-600'>{t(step.error)}</p>}
              <p className='text-[11px] text-neutral-400'>{step.device_name}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
