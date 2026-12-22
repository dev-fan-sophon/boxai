import { ArrowsClockwise, CheckCircle, CircleNotch, EnvelopeSimple, Pause, Play, Prohibit, Question, Tray, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { mailboxApi, MailboxApiError } from '../api-mailbox'
import type { MailboxCounts, MailboxError, MailboxInput, MailboxLogEntry, MailboxSecurity, MailboxStatus } from '../api-mailbox'
import i18n from '../i18n'
import { useTranslatedMap } from '../translation'
import { Button } from './button'
import { Segmented } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { Sheet } from './sheet'
import { SubtleNumber } from './subtle-number'
import { TranslatedText } from './translatable'

/**
 * A recruiting desk's mailbox: the company mailbox applications arrive in. Ebox reads it every
 * five minutes, keeps each résumé in the desk's folder and prepares a candidate task; what it is
 * unsure of waits here for someone to confirm. Managers connect, pause, and disconnect it.
 */

const ERRORS: Record<MailboxError, string> = {
  auth: 'The mail server refused the username or app password.',
  host: 'The mail server address could not be found.',
  connect: 'Could not reach the mail server. Check the address and port.',
  tls: 'The secure connection failed. Check TLS or STARTTLS and the port.',
  folder: 'That folder does not exist in the mailbox.',
  storage: 'The team’s file storage is full, so résumés cannot be kept.',
  key: 'The saved password cannot be opened. Connect the mailbox again.',
  balance: 'There is not enough balance to sort applications.',
  failed: 'Something went wrong while reading the mailbox. Ebox will try again.',
}

const REASONS: Record<string, string> = {
  automatic: 'Automatic message',
  filter: 'Did not match the filter',
  not_application: 'Not an application',
  too_large: 'Too large',
  unsure: 'Position unsure',
  no_position: 'No matching position',
}

type Preset = { id: string; label: string; host: (domain: string) => string; port: number; security: MailboxSecurity; hint: string }
/** Mail services Vietnamese companies commonly use; Zimbra and cPanel mail live at mail.<their domain>. */
const PRESETS: Preset[] = [
  { id: 'google', label: 'Google Workspace', host: () => 'imap.gmail.com', port: 993, security: 'tls', hint: 'Turn on 2-Step Verification, then create an app password in your Google account.' },
  { id: 'microsoft', label: 'Microsoft 365', host: () => 'outlook.office365.com', port: 993, security: 'tls', hint: 'Your IT admin must allow IMAP with an app password for this mailbox.' },
  { id: 'zimbra', label: 'Zimbra', host: (domain) => `mail.${domain || 'congty.vn'}`, port: 993, security: 'tls', hint: 'Often used by Vietnamese mail hosts. Use the mailbox password or an app password.' },
  { id: 'cpanel', label: 'cPanel', host: (domain) => `mail.${domain || 'congty.vn'}`, port: 993, security: 'tls', hint: 'Mail from your web hosting. The settings are in cPanel under Email Accounts.' },
  { id: 'other', label: 'Other', host: () => '', port: 993, security: 'tls', hint: 'Ask whoever runs your company mail for the IMAP server and port.' },
]

const field = 'h-10 w-full rounded-xl border border-ink/[0.1] bg-surface px-3 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'

function errorText(error: unknown): string {
  if (error instanceof MailboxApiError && error.code) return ERRORS[error.code]
  return error instanceof Error ? error.message : String(error)
}

function ago(ms: number): string {
  const minutes = Math.round((ms - Date.now()) / 60_000)
  const format = new Intl.RelativeTimeFormat(i18n.language || 'en', { numeric: 'auto' })
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute')
  if (Math.abs(minutes) < 48 * 60) return format.format(Math.round(minutes / 60), 'hour')
  return format.format(Math.round(minutes / 1440), 'day')
}

export function MailboxCard(props: { spaceId: string; canManage: boolean }) {
  const { t } = useTranslation()
  const { spaceId } = props
  const [status, setStatus] = useState<MailboxStatus | null>(null)
  const [editing, setEditing] = useState(false)
  const [log, setLog] = useState<MailboxLogEntry[] | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    mailboxApi.get(spaceId).then(setStatus, () => setStatus(null))
  }, [spaceId])
  useEffect(load, [load])
  // While a read runs, check back every few seconds; otherwise every minute.
  useEffect(() => {
    const timer = window.setInterval(load, status?.syncing ? 3000 : 60_000)
    return () => window.clearInterval(timer)
  }, [load, status?.syncing])

  if (!status || !status.eligible) return null
  const mailbox = status.mailbox

  const act = async (run: () => Promise<MailboxStatus | void>) => {
    setBusy(true)
    try {
      const next = await run()
      if (next) setStatus(next)
      else load()
    } catch (error) {
      toast.error(t(errorText(error)))
    } finally {
      setBusy(false)
    }
  }

  const disconnect = () => {
    if (!window.confirm(t('Disconnect the mailbox? Applications already filed stay in the desk.'))) return
    void act(() => mailboxApi.disconnect(spaceId))
  }

  const state = !mailbox ? 'off' : mailbox.state === 'paused' ? 'paused' : mailbox.last_error ? 'error' : 'on'
  const pill = {
    off: ['bg-ink/[0.05] text-neutral-500', 'Not connected'],
    on: ['bg-emerald-50 text-emerald-700', 'Connected'],
    paused: ['bg-amber-50 text-amber-700', 'Paused'],
    error: ['bg-rose-50 text-rose-700', 'Needs attention'],
  }[state]

  return (
    <section className='rounded-[20px] border border-ink/[0.06] bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_24px_-12px_rgba(0,0,0,0.08)]'>
      <div className='flex items-start gap-3'>
        <span className='flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600'>
          <EnvelopeSimple size={18} weight='duotone' />
        </span>
        <div className='min-w-0 flex-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h2 className='text-[15px] font-semibold text-neutral-950'>{t('Application mailbox')}</h2>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${pill[0]}`}>{t(pill[1]!)}</span>
            {status.syncing && <CircleNotch size={14} className='t-spinner animate-spin text-neutral-400' aria-label={t('Checking mail')} />}
          </div>
          <p className='mt-0.5 truncate text-[12px] text-neutral-500'>
            {!mailbox
              ? t('Applications sent to your company mailbox become candidate tasks here.')
              : [mailbox.username, mailbox.last_sync ? t('checked {{when}}', { when: ago(mailbox.last_sync) }) : t('not checked yet')].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      {!mailbox && (
        <div className='mt-4'>
          {!status.key_ready ? (
            <p className='rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-800'>{t('The server is not set up to keep mailbox passwords yet. Ask BoxAI support.')}</p>
          ) : props.canManage ? (
            <Button variant='primary' onClick={() => setEditing(true)}>
              {t('Connect mailbox')}
            </Button>
          ) : (
            <p className='text-[13px] text-neutral-500'>{t('A manager of this desk can connect it.')}</p>
          )}
        </div>
      )}

      {mailbox && (
        <>
          {mailbox.last_error && (
            <p className='mt-4 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[13px] text-rose-800'>
              <WarningCircle size={16} className='mt-0.5 shrink-0' />
              {t(ERRORS[mailbox.last_error])}
            </p>
          )}
          <Counts counts={mailbox.counts} />
          {mailbox.waiting.length > 0 && (
            <div className='mt-4'>
              <h3 className='text-[12px] font-medium text-neutral-500'>{t('Waiting for you to confirm')}</h3>
              <ul className='mt-1.5 grid gap-1'>
                {mailbox.waiting.map((item) => (
                  <li key={item.thread_id}>
                    <a
                      href={`/ebox/t/${item.thread_id}`}
                      className='t-hover flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] text-neutral-800 hover:bg-ink/[0.04]'
                    >
                      <Question size={16} weight='duotone' className='shrink-0 text-amber-500' />
                      <span className='shrink-0 text-neutral-400 tabular-nums'>#{item.number}</span>
                      <span className='min-w-0 flex-1 truncate font-medium'><TranslatedText text={item.title} /></span>
                      <span className='shrink-0 text-[12px] text-neutral-500'>{item.position ? <TranslatedText text={item.position} /> : t('Position unsure')}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className='mt-4 flex flex-wrap gap-2'>
            {mailbox.state === 'active' && (
              <Button size='sm' disabled={busy || status.syncing} onClick={() => void act(() => mailboxApi.sync(spaceId))}>
                <ArrowsClockwise size={14} className='mr-1.5' />
                {t('Check now')}
              </Button>
            )}
            {props.canManage && (
              <>
                <Button size='sm' disabled={busy} onClick={() => void act(() => mailboxApi.pause(spaceId, mailbox.state === 'active'))}>
                  {mailbox.state === 'active' ? <Pause size={14} className='mr-1.5' /> : <Play size={14} className='mr-1.5' />}
                  {mailbox.state === 'active' ? t('Pause') : t('Resume')}
                </Button>
                <Button size='sm' disabled={busy} onClick={() => setEditing(true)}>
                  {t('Settings')}
                </Button>
                <Button size='sm' disabled={busy} onClick={() => void mailboxApi.log(spaceId).then(setLog, (error: unknown) => toast.error(t(errorText(error))))}>
                  {t('Recent mail')}
                </Button>
                <Button size='sm' disabled={busy} className='text-rose-600' onClick={disconnect}>
                  {t('Disconnect')}
                </Button>
              </>
            )}
          </div>
        </>
      )}

      {editing && <ConnectSheet spaceId={spaceId} status={status} onClose={() => setEditing(false)} onSaved={(next) => setStatus(next)} />}
      {log && <LogSheet entries={log} onClose={() => setLog(null)} />}
    </section>
  )
}

/** The four counts as tiles over one bar, so the share of each shows at a glance. */
function Counts(props: { counts: MailboxCounts }) {
  const { t } = useTranslation()
  const { received, filed, needs_confirm, ignored } = props.counts
  const tiles: { label: string; value: number; tone: string; icon: ReactNode }[] = [
    { label: 'Received', value: received, tone: 'bg-neutral-300', icon: <Tray size={15} className='text-neutral-500' /> },
    { label: 'Filed', value: filed, tone: 'bg-emerald-500', icon: <CheckCircle size={15} weight='duotone' className='text-emerald-600' /> },
    { label: 'To confirm', value: needs_confirm, tone: 'bg-amber-500', icon: <Question size={15} weight='duotone' className='text-amber-600' /> },
    { label: 'Ignored', value: ignored, tone: 'bg-ink/[0.15]', icon: <Prohibit size={15} className='text-neutral-400' /> },
  ]
  const total = Math.max(1, filed + needs_confirm + ignored)
  return (
    <div className='mt-4'>
      <div className='grid grid-cols-4 gap-2'>
        {tiles.map((tile) => (
          <div key={tile.label} className='rounded-xl bg-ink/[0.03] px-2.5 py-2'>
            <div className='flex items-center gap-1 text-[11px] text-neutral-500'>
              {tile.icon}
              <span className='truncate'>{t(tile.label)}</span>
            </div>
            <div className='mt-0.5 text-[18px] font-semibold text-neutral-950 tabular-nums'>
              <SubtleNumber value={tile.value} />
            </div>
          </div>
        ))}
      </div>
      {received > 0 && (
        <div className='mt-2 flex h-1.5 overflow-hidden rounded-full bg-ink/[0.05]' aria-hidden>
          {tiles.slice(1).map((tile) => (
            <span key={tile.label} className={`${tile.tone} transition-[width] duration-(--motion-chart) ease-out`} style={{ width: `${(tile.value / total) * 100}%` }} />
          ))}
        </div>
      )}
    </div>
  )
}

function ConnectSheet(props: { spaceId: string; status: MailboxStatus; onClose: () => void; onSaved: (status: MailboxStatus) => void }) {
  const { t } = useTranslation()
  const saved = props.status.mailbox
  const [preset, setPreset] = useState<string>(saved ? 'other' : 'google')
  const [input, setInput] = useState<MailboxInput>({
    host: saved?.host ?? 'imap.gmail.com',
    port: saved?.port || 993,
    security: saved?.security === 'starttls' ? 'starttls' : 'tls',
    username: saved?.username ?? '',
    password: '',
    folder: saved?.folder || 'INBOX',
    filter: saved?.filter ?? '',
  })
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  const [tested, setTested] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (change: Partial<MailboxInput>) => {
    setInput((current) => ({ ...current, ...change }))
    setTested(null)
  }
  const domain = input.username.includes('@') ? input.username.split('@')[1]! : ''
  const choose = (id: string) => {
    const chosen = PRESETS.find((item) => item.id === id)!
    setPreset(id)
    set({ host: chosen.host(domain), port: chosen.port, security: chosen.security })
  }
  const hint = PRESETS.find((item) => item.id === preset)?.hint
  const body = (): MailboxInput => ({ ...input, password: input.password || undefined })

  const test = async () => {
    setBusy('test')
    try {
      const result = await mailboxApi.test(props.spaceId, body())
      setTested({ ok: true, text: t('Connected. The folder has {{count}} messages.', { count: result.messages }) })
    } catch (error) {
      setTested({ ok: false, text: t(errorText(error)) })
    } finally {
      setBusy(null)
    }
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('save')
    try {
      props.onSaved(await mailboxApi.save(props.spaceId, body()))
      toast.success(t('Mailbox connected. Ebox checks it every 5 minutes.'))
      props.onClose()
    } catch (error) {
      setTested({ ok: false, text: t(errorText(error)) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Sheet label={t('Connect mailbox')} onClose={props.onClose}>
      <form className='grid gap-4 px-5 pb-6' onSubmit={(event) => void save(event)}>
        <div>
          <h2 className='text-[17px] font-semibold text-neutral-950'>{t('Connect mailbox')}</h2>
          <p className='mt-1 text-[13px] text-neutral-500'>
            {t('Ebox reads new mail every 5 minutes, keeps résumés in the CV folder and prepares candidate tasks. It never sends or deletes mail.')}
          </p>
        </div>
        <div className='flex flex-wrap gap-1.5' role='radiogroup' aria-label={t('Mail service')}>
          {PRESETS.map((item) => (
            <button
              key={item.id}
              type='button'
              role='radio'
              aria-checked={preset === item.id}
              onClick={() => choose(item.id)}
              className={`t-press rounded-full px-3 py-1.5 text-[13px] font-medium ${preset === item.id ? 'bg-[#0a7cff] text-white' : 'bg-ink/[0.05] text-neutral-700 hover:bg-ink/[0.08]'}`}
            >
              {item.id === 'other' ? t(item.label) : item.label}
            </button>
          ))}
        </div>
        {hint && <p className='-mt-2 text-[12px] text-neutral-500'>{t(hint)}</p>}
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Email address')}
          <input className={field} type='email' autoComplete='off' value={input.username} onChange={(event) => set({ username: event.target.value.trim() })} placeholder='tuyendung@congty.vn' required />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('App password')}
          <input
            className={field}
            type='password'
            autoComplete='new-password'
            value={input.password}
            onChange={(event) => set({ password: event.target.value })}
            placeholder={saved ? t('Unchanged') : ''}
            required={!saved}
          />
          <span className='text-[12px] text-neutral-500'>{t('Stored encrypted. Nobody can see it again, not even managers.')}</span>
        </label>
        <div className='grid grid-cols-[minmax(0,1fr)_96px] gap-2'>
          <label className='grid gap-1 text-[13px] text-neutral-600'>
            {t('Mail server (IMAP)')}
            <input className={field} value={input.host} onChange={(event) => set({ host: event.target.value.trim() })} placeholder='mail.congty.vn' required />
          </label>
          <label className='grid gap-1 text-[13px] text-neutral-600'>
            {t('Port')}
            <input className={field} type='number' min={1} max={65535} value={input.port} onChange={(event) => set({ port: Number(event.target.value) })} required />
          </label>
        </div>
        <div className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Security')}
          <Segmented
            label={t('Security')}
            value={input.security}
            onChange={(security) => set({ security, port: security === 'tls' ? 993 : 143 })}
            options={[
              { value: 'tls', label: 'SSL/TLS' },
              { value: 'starttls', label: 'STARTTLS' },
            ]}
            className='self-start'
          />
        </div>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Folder')}
          <input className={field} value={input.folder} onChange={(event) => set({ folder: event.target.value })} placeholder='INBOX' />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Only mail containing (optional)')}
          <input className={field} value={input.filter} onChange={(event) => set({ filter: event.target.value })} placeholder='tuyendung@congty.vn' />
          <span className='text-[12px] text-neutral-500'>{t('An address or words in the recipient or subject, such as a recruiting alias.')}</span>
        </label>
        {tested && (
          <p className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[13px] ${tested.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`} role='status'>
            {tested.ok ? <CheckCircle size={16} className='mt-0.5 shrink-0' /> : <WarningCircle size={16} className='mt-0.5 shrink-0' />}
            {tested.text}
          </p>
        )}
        <div className='flex gap-2'>
          <Button disabled={busy !== null || (!input.password && !saved)} onClick={() => void test()}>
            {busy === 'test' && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
            {t('Test connection')}
          </Button>
          <Button type='submit' variant='primary' disabled={busy !== null}>
            {busy === 'save' && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
            {t('Save')}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

const OUTCOME: Record<MailboxLogEntry['outcome'], { icon: ReactNode; label: string }> = {
  filed: { icon: <CheckCircle size={16} weight='duotone' className='text-emerald-600' />, label: 'Filed' },
  confirm: { icon: <Question size={16} weight='duotone' className='text-amber-600' />, label: 'To confirm' },
  ignored: { icon: <Prohibit size={16} className='text-neutral-400' />, label: 'Ignored' },
  failed: { icon: <WarningCircle size={16} className='text-rose-600' />, label: 'Failed' },
}

function LogSheet(props: { entries: MailboxLogEntry[]; onClose: () => void }) {
  const { t } = useTranslation()
  const tr = useTranslatedMap(props.entries.flatMap((entry) => (entry.position ? [entry.position] : [])))
  return (
    <Sheet label={t('Recent mail')} onClose={props.onClose}>
      <div className='px-5 pb-6'>
        <h2 className='text-[17px] font-semibold text-neutral-950'>{t('Recent mail')}</h2>
        {props.entries.length === 0 && <p className='mt-3 text-[13px] text-neutral-500'>{t('No mail read yet.')}</p>}
        <ul className='mt-3 grid gap-1'>
          {props.entries.map((entry) => {
            const outcome = OUTCOME[entry.outcome]
            const why = entry.outcome === 'failed' ? ERRORS[entry.reason as MailboxError] : REASONS[entry.reason]
            const row = (
              <>
                <span className='mt-0.5 shrink-0'>{outcome.icon}</span>
                <span className='min-w-0 flex-1'>
                  <span className='block truncate text-[13px] font-medium text-neutral-900'>{entry.subject || t('(no subject)')}</span>
                  <span className='block truncate text-[12px] text-neutral-500'>
                    {[entry.sender, entry.position && tr(entry.position), why ? t(why) : t(outcome.label), ago(entry.at)].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </>
            )
            return (
              <li key={`${entry.at}-${entry.subject}-${entry.sender}`}>
                {entry.thread_id ? (
                  <a href={`/ebox/t/${entry.thread_id}`} className='t-hover flex items-start gap-2 rounded-xl px-2 py-2 hover:bg-ink/[0.04]'>
                    {row}
                  </a>
                ) : (
                  <div className='flex items-start gap-2 px-2 py-2'>{row}</div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </Sheet>
  )
}
