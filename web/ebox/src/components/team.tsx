import { ArrowLeft, Copy, Key, Trash } from '@phosphor-icons/react'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { glossaryApi, inviteLink, spaceApi, teamRolesApi, workspaceApi } from '../api'
import type {
  GlossaryTerm,
  Me,
  Space,
  TeamRoles as TeamRolesData,
  Workspace,
  WorkspaceAuditEvent,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceServiceAccount,
  WorkspaceUsageRow,
} from '../api'
import { Button } from './button'
import { TeamWork } from './team-work'
import { Picker, Segmented } from './controls'
import { formatTime } from '../format'
import { nameColor } from './name-color'
import { toast } from './liquid-glass/glass-toast'

const field =
  'h-10 w-full rounded-xl border border-ink/[0.1] bg-surface px-3 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function date(seconds: number): string {
  return formatTime(seconds * 1000)
}

/** Quota is the gateway's billing unit; people read dollars. */
function usd(quota: number, perUnit: number): string {
  const dollars = quota / perUnit
  // Cents hide a single cheap request, so smaller amounts get more digits.
  return `$${dollars !== 0 && Math.abs(dollars) < 0.01 ? dollars.toFixed(4) : dollars.toFixed(2)}`
}

/** An admin's monthly-limit field in dollars; empty means no limit. Saves when it loses focus. */
function LimitInput(props: { limit: number; perUnit: number; onSave: (quota: number) => Promise<boolean> }) {
  const { t } = useTranslation()
  const shown = props.limit > 0 ? String(props.limit / props.perUnit) : ''
  const [value, setValue] = useState(shown)
  useEffect(() => setValue(shown), [shown])
  const save = () => {
    if (value === shown) return
    const dollars = value.trim() === '' ? 0 : Number(value)
    if (!Number.isFinite(dollars) || dollars < 0) {
      setValue(shown)
      return
    }
    void props.onSave(Math.round(dollars * props.perUnit)).then((saved) => {
      if (!saved) setValue(shown)
    })
  }
  return (
    <label className='flex items-center gap-1 text-[12px] text-neutral-500'>
      {t('Monthly limit')} $
      <input
        className='h-8 w-20 rounded-lg border border-ink/[0.1] bg-surface px-2 text-[13px] text-neutral-900 tabular-nums outline-none focus:border-[#0a7cff]'
        inputMode='decimal'
        placeholder={t('None')}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </label>
  )
}

function Section(props: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className='rounded-2xl border border-ink/[0.07] bg-surface/80 p-4 md:p-5'>
      <h2 className='text-[15px] font-semibold text-neutral-900'>{props.title}</h2>
      {props.description && <p className='mt-1 text-[13px] text-neutral-500'>{props.description}</p>}
      <div className='mt-4'>{props.children}</div>
    </section>
  )
}

/** Creating a team: its name and the short name that becomes its subdomain. */
function CreateWorkspace(props: { onCreated: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [shortName, setShortName] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await workspaceApi.create(name, shortName)
      props.onCreated()
    } catch (error) {
      toast.error(t('Could not create the team'), { description: t(message(error)) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section
      title={t('Create a team')}
      description={t('A team shares Ebox with its members. You can belong to one team at a time.')}
    >
      <form className='grid gap-3' onSubmit={(event) => void submit(event)}>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Team name')}
          <input className={field} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Short name')}
          <div className='flex items-center gap-2'>
            <input
              className={`${field} font-mono`}
              value={shortName}
              maxLength={32}
              onChange={(event) => setShortName(event.target.value.toLowerCase())}
              pattern='[a-z0-9](?:[a-z0-9]|-[a-z0-9]){2,31}'
              required
            />
            <span className='shrink-0 text-neutral-500'>.you-box.com</span>
          </div>
          <span className='text-[12px] text-neutral-500'>
            {t('3 to 32 lowercase letters, digits, or hyphens. It cannot be changed later.')}
          </span>
        </label>
        <div>
          <Button type='submit' variant='primary' disabled={busy}>
            {t('Create team')}
          </Button>
        </div>
      </form>
    </Section>
  )
}

function Members(props: { me: Me; admin: boolean; perUnit: number; onLeft: () => void }) {
  const { t } = useTranslation()
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const load = useCallback(() => {
    workspaceApi.members().then(setMembers, (error: unknown) => toast.error(t(message(error))))
  }, [t])
  useEffect(load, [load])

  const run = async (action: () => Promise<void>, after: () => void = load) => {
    try {
      await action()
      after()
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    }
  }

  return (
    <Section title={t('Members')}>
      <ul className='divide-y divide-ink/[0.06]'>
        {members.map((member) => {
          const self = member.user_id === props.me.id
          return (
            <li key={member.user_id} className='flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5'>
              <div className='w-full min-w-0 sm:w-auto sm:flex-1'>
                <p className='truncate text-[14px] text-neutral-900'>
                  {member.display_name || member.username}
                  {self && <span className='ml-1 text-neutral-500'>({t('you')})</span>}
                </p>
                <p className='truncate text-[12px] text-neutral-500'>{member.email || member.username}</p>
                <p className='text-[12px] text-neutral-500 tabular-nums'>
                  {member.monthly_limit > 0
                    ? t('{{used}} of {{limit}} this month', {
                        used: usd(member.month_used, props.perUnit),
                        limit: usd(member.monthly_limit, props.perUnit),
                      })
                    : t('{{used}} this month', { used: usd(member.month_used, props.perUnit) })}
                </p>
              </div>
              {props.admin && (
                <LimitInput
                  limit={member.monthly_limit}
                  perUnit={props.perUnit}
                  onSave={(quota) => run(() => workspaceApi.setLimit(member.user_id, quota))}
                />
              )}
              {props.admin && !self ? (
                <Picker
                  label={t('Role')}
                  className='w-28'
                  value={member.role}
                  onChange={(value) => value && void run(() => workspaceApi.setRole(member.user_id, value as WorkspaceRole))}
                  options={[
                    { value: 'member', label: t('Member') },
                    { value: 'admin', label: t('Admin') },
                  ]}
                />
              ) : (
                <span className='text-[13px] text-neutral-600'>{member.role === 'admin' ? t('Admin') : t('Member')}</span>
              )}
              {self ? (
                <Button size='sm' onClick={() => void run(() => workspaceApi.removeMember(member.user_id), props.onLeft)}>
                  {t('Leave')}
                </Button>
              ) : (
                props.admin && (
                  <Button size='sm' onClick={() => void run(() => workspaceApi.removeMember(member.user_id))}>
                    {t('Remove')}
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function Invites() {
  const { t } = useTranslation()
  const [invites, setInvites] = useState<WorkspaceInvite[]>([])
  const [role, setRole] = useState<WorkspaceRole>('member')
  const [days, setDays] = useState(7)
  const [maxUses, setMaxUses] = useState(10)
  const [link, setLink] = useState('')
  const load = useCallback(() => {
    workspaceApi.invites().then(setInvites, (error: unknown) => toast.error(t(message(error))))
  }, [t])
  useEffect(load, [load])

  const create = async () => {
    try {
      const created = await workspaceApi.createInvite(role, days, maxUses)
      setLink(inviteLink(created.code))
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const copy = async () => {
    await navigator.clipboard.writeText(link).catch(() => undefined)
    toast.success(t('Link copied'))
  }

  return (
    <Section
      title={t('Invite links')}
      description={t('Anyone with a link can join until it expires or runs out of uses. The link is shown only once.')}
    >
      <div className='flex flex-wrap items-end gap-3'>
        <div className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Role')}
          <Segmented
            label={t('Role')}
            value={role}
            onChange={setRole}
            options={[
              { value: 'member', label: t('Member') },
              { value: 'admin', label: t('Admin') },
            ]}
          />
        </div>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Valid for (days)')}
          <input className={`${field} w-24`} type='number' min={1} max={30} value={days} onChange={(event) => setDays(Number(event.target.value))} />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Uses')}
          <input className={`${field} w-24`} type='number' min={1} max={1000} value={maxUses} onChange={(event) => setMaxUses(Number(event.target.value))} />
        </label>
        <Button variant='primary' onClick={() => void create()}>
          {t('Create link')}
        </Button>
      </div>

      {link && (
        <div className='mt-4 flex flex-col items-start gap-3 rounded-xl bg-neutral-50 p-3 sm:flex-row sm:items-center'>
          <QRCodeSVG value={link} size={128} className='shrink-0 rounded-lg bg-surface p-2' />
          <div className='min-w-0 flex-1'>
            <p className='text-[13px] text-neutral-600'>{t('Scan the code or send the link.')}</p>
            <p className='mt-1 font-mono text-[12px] break-all text-neutral-900'>{link}</p>
            <Button size='sm' className='mt-2 gap-1.5' onClick={() => void copy()}>
              <Copy size={14} />
              {t('Copy link')}
            </Button>
          </div>
        </div>
      )}

      {invites.length > 0 && (
        <ul className='mt-4 divide-y divide-ink/[0.06]'>
          {invites.map((invite) => (
            <li key={invite.id} className='flex items-center gap-3 py-2 text-[13px] text-neutral-700'>
              <span className='flex-1'>
                {invite.role === 'admin' ? t('Admin') : t('Member')} · {t('{{used}} of {{max}} used', { used: invite.uses, max: invite.max_uses })} ·{' '}
                {t('expires {{date}}', { date: date(invite.expires_at) })}
              </span>
              <button
                type='button'
                aria-label={t('Revoke link')}
                className='rounded-full p-1.5 text-neutral-500 hover:bg-ink/[0.05] hover:text-rose-600'
                onClick={() =>
                  void workspaceApi.revokeInvite(invite.id).then(load, (error: unknown) => toast.error(t(message(error))))
                }
              >
                <Trash size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** Last 30 days of team spend, by person (or service account) and by model. */
function Usage(props: { perUnit: number }) {
  const { t } = useTranslation()
  const [rows, setRows] = useState<WorkspaceUsageRow[] | null>(null)
  useEffect(() => {
    workspaceApi.usage(30).then((result) => setRows(result.rows ?? []), (error: unknown) => toast.error(t(message(error))))
  }, [t])
  const total = (key: (row: WorkspaceUsageRow) => string) => {
    const sums = new Map<string, { quota: number; requests: number }>()
    for (const row of rows ?? []) {
      const sum = sums.get(key(row)) ?? { quota: 0, requests: 0 }
      sum.quota += row.quota
      sum.requests += row.requests
      sums.set(key(row), sum)
    }
    return [...sums.entries()].sort((a, b) => b[1].quota - a[1].quota)
  }
  const table = (title: string, entries: [string, { quota: number; requests: number }][]) => (
    <div className='min-w-0'>
      <h3 className='text-[13px] font-medium text-neutral-700'>{title}</h3>
      <ul className='mt-1 divide-y divide-ink/[0.06] text-[13px]'>
        {entries.map(([name, sum]) => (
          <li key={name} className='flex items-center gap-3 py-1.5'>
            <span className='min-w-0 flex-1 truncate text-neutral-900'>{name}</span>
            <span className='text-neutral-500 tabular-nums'>{t('{{count}} requests', { count: sum.requests })}</span>
            <span className='w-20 text-right text-neutral-900 tabular-nums'>{usd(sum.quota, props.perUnit)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
  const spent = (rows ?? []).reduce((sum, row) => sum + row.quota, 0)
  return (
    <Section title={t('Usage')} description={t('What the team paid for in the last 30 days.')}>
      {rows === null ? (
        <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
      ) : rows.length === 0 ? (
        <p className='text-[13px] text-neutral-500'>{t('No usage yet.')}</p>
      ) : (
        <>
          <p className='text-[22px] font-semibold text-neutral-900 tabular-nums'>{usd(spent, props.perUnit)}</p>
          <div className='mt-3 grid gap-4 md:grid-cols-2'>
            {table(t('By person'), total((row) => row.username || `#${row.user_id}`))}
            {table(t('By model'), total((row) => row.model_name))}
          </div>
        </>
      )}
    </Section>
  )
}

/** API keys the team's own systems use; the team pays for every call. */
function ServiceAccounts(props: { perUnit: number }) {
  const { t } = useTranslation()
  const [accounts, setAccounts] = useState<WorkspaceServiceAccount[]>([])
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const load = useCallback(() => {
    workspaceApi.serviceAccounts().then(setAccounts, (error: unknown) => toast.error(t(message(error))))
  }, [t])
  useEffect(load, [load])

  const create = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const created = await workspaceApi.createServiceAccount(name)
      setKey(created.key)
      setName('')
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const copy = async () => {
    await navigator.clipboard.writeText(key).catch(() => undefined)
    toast.success(t('Key copied'))
  }
  const remove = async (account: WorkspaceServiceAccount) => {
    if (!window.confirm(t('Delete {{name}}? Its key stops working at once.', { name: account.name }))) return
    try {
      await workspaceApi.removeServiceAccount(account.user_id)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  return (
    <Section
      title={t('Service accounts')}
      description={t('API keys for your own systems, such as an ERP or a script. The team pays for every call they make.')}
    >
      <form className='flex flex-wrap items-end gap-3' onSubmit={(event) => void create(event)}>
        <label className='grid flex-1 gap-1 text-[13px] text-neutral-600'>
          {t('Name')}
          <input className={field} value={name} maxLength={20} placeholder={t('e.g. ERP sync')} onChange={(event) => setName(event.target.value)} required />
        </label>
        <Button type='submit' variant='primary'>
          {t('Create key')}
        </Button>
      </form>

      {key && (
        <div className='mt-4 rounded-xl bg-neutral-50 p-3'>
          <p className='text-[13px] text-neutral-600'>{t('Copy this key now. It is shown only once.')}</p>
          <p className='mt-1 font-mono text-[12px] break-all text-neutral-900'>{key}</p>
          <Button size='sm' className='mt-2 gap-1.5' onClick={() => void copy()}>
            <Copy size={14} />
            {t('Copy key')}
          </Button>
        </div>
      )}

      {accounts.length > 0 && (
        <ul className='mt-4 divide-y divide-ink/[0.06]'>
          {accounts.map((account) => (
            <li key={account.user_id} className='flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5'>
              <div className='flex w-full min-w-0 items-center gap-3 sm:w-auto sm:flex-1'>
                <Key size={16} className='shrink-0 text-neutral-400' />
                <div className='min-w-0 flex-1'>
                  <p className='truncate text-[14px] text-neutral-900'>{account.name}</p>
                  <p className='truncate font-mono text-[12px] text-neutral-500'>
                    {account.key_preview} · {t('{{used}} this month', { used: usd(account.month_used, props.perUnit) })}
                  </p>
                </div>
              </div>
              <LimitInput
                limit={account.monthly_limit}
                perUnit={props.perUnit}
                onSave={async (quota) => {
                  try {
                    await workspaceApi.setLimit(account.user_id, quota)
                    load()
                    return true
                  } catch (error) {
                    toast.error(t(message(error)))
                    return false
                  }
                }}
              />
              <button
                type='button'
                aria-label={t('Delete key')}
                className='ml-auto rounded-full p-1.5 text-neutral-500 hover:bg-ink/[0.05] hover:text-rose-600'
                onClick={() => void remove(account)}
              >
                <Trash size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** Limits and top-ups are recorded in quota; show them in dollars. */
function auditDetail(event: WorkspaceAuditEvent, perUnit: number): string {
  if (event.action !== 'member.limit' && event.action !== 'billing.topup') return event.detail
  return event.detail.replace(/^([+-]?)(\d+)/, (_, sign: string, quota: string) => sign + usd(Number(quota), perUnit))
}

function Audit(props: { perUnit: number }) {
  const { t } = useTranslation()
  const [events, setEvents] = useState<WorkspaceAuditEvent[]>([])
  useEffect(() => {
    workspaceApi.audit(1).then((page) => setEvents(page.items ?? []), (error: unknown) => toast.error(t(message(error))))
  }, [t])
  return (
    <Section title={t('Audit log')} description={t('Changes to the team, its members, and its links. Messages are never recorded here.')}>
      {events.length === 0 ? (
        <p className='text-[13px] text-neutral-500'>{t('No changes yet.')}</p>
      ) : (
        <ul className='divide-y divide-ink/[0.06] text-[13px]'>
          {events.map((event) => (
            <li key={event.id} className='flex flex-wrap gap-x-3 py-2'>
              <span className='text-neutral-500 tabular-nums'>{date(event.created_at)}</span>
              <span className='text-neutral-900'>{event.actor_username || `#${event.actor_user_id}`}</span>
              <span className='font-mono text-neutral-700'>{event.action}</span>
              {event.target_username && <span className='text-neutral-900'>{event.target_username}</span>}
              {event.detail && <span className='text-neutral-500'>{auditDetail(event, props.perUnit)}</span>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** The team page at /ebox/team: create a team, or manage the one you are in. */
/**
 * The team's roles, such as Director or Accounting: admins define them once
 * and give them to members, and every Space whose Box uses a role with the
 * same id lets its holders act in it.
 */
function TeamRoles(props: { admin: boolean }) {
  const { t, i18n } = useTranslation()
  const [data, setData] = useState<TeamRolesData | null>(null)
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [custom, setCustom] = useState('')
  const lang = i18n.language.startsWith('vi') ? 'vi' : 'en'
  const load = useCallback(() => {
    teamRolesApi.get(lang).then(setData, (error: unknown) => toast.error(t(message(error))))
    workspaceApi.members().then(setMembers, () => setMembers([]))
  }, [lang, t])
  useEffect(load, [load])

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  if (!data) return null
  const defined = new Set(data.roles.map((role) => role.id))
  const presets = data.presets.filter((role) => !defined.has(role.id))
  const held = (userId: number) => data.holders.filter((row) => row.user_id === userId).map((row) => row.role)

  return (
    <Section
      title={t('Team roles')}
      description={t('Give people roles once, such as Director or Accounting. Every space whose Box uses a role lets its holders act there.')}
    >
      <div className='flex flex-wrap gap-1.5'>
        {data.roles.length === 0 && <p className='text-[13px] text-neutral-500'>{t('No roles yet.')}</p>}
        {data.roles.map((role) => (
          <span key={role.id} className='flex items-center gap-1 rounded-full bg-neutral-100 py-1 pr-1.5 pl-3 text-[13px] text-neutral-800'>
            {role.label}
            {props.admin && (
              <button
                type='button'
                aria-label={t('Remove {{name}}', { name: role.label })}
                className='rounded-full p-0.5 text-neutral-400 hover:bg-ink/[0.06] hover:text-neutral-700'
                onClick={() => void run(() => teamRolesApi.set(data.roles.filter((item) => item.id !== role.id)))}
              >
                <Trash size={12} />
              </button>
            )}
          </span>
        ))}
      </div>
      {props.admin && (
        <div className='mt-3 grid gap-2'>
          {presets.length > 0 && (
            <div className='flex flex-wrap items-center gap-1.5'>
              <span className='text-[12px] text-neutral-500'>{t('Common roles')}</span>
              {presets.map((role) => (
                <button
                  key={role.id}
                  type='button'
                  onClick={() => void run(() => teamRolesApi.set([...data.roles, role]))}
                  className='rounded-full border border-dashed border-ink/[0.15] px-3 py-1 text-[13px] text-neutral-600 hover:border-[#0a7cff] hover:text-[#0a7cff]'
                >
                  + {role.label}
                </button>
              ))}
            </div>
          )}
          <form
            className='flex gap-2'
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              const label = custom.trim()
              if (!label) return
              void run(() => teamRolesApi.set([...data.roles, { id: '', label }])).then(() => setCustom(''))
            }}
          >
            <input className={field} value={custom} maxLength={40} placeholder={t('A role of your own, such as Warehouse')} onChange={(event) => setCustom(event.target.value)} />
            <Button type='submit' className='shrink-0 whitespace-nowrap' disabled={!custom.trim()}>
              {t('Add')}
            </Button>
          </form>
        </div>
      )}
      {data.roles.length > 0 && (
        <ul className='mt-4 divide-y divide-ink/[0.06]'>
          {members.map((member) => {
            const mine = held(member.user_id)
            return (
              <li key={member.user_id} className='flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2'>
                <span className='min-w-0 flex-1 truncate text-[14px] font-medium' style={{ color: nameColor(member.user_id) }}>
                  {member.display_name || member.username}
                </span>
                <span className='flex flex-wrap gap-1'>
                  {data.roles.map((role) => {
                    const on = mine.includes(role.id)
                    if (!props.admin && !on) return null
                    return (
                      <button
                        key={role.id}
                        type='button'
                        aria-pressed={on}
                        disabled={!props.admin}
                        onClick={() =>
                          void run(() => teamRolesApi.setMember(member.user_id, on ? mine.filter((id) => id !== role.id) : [...mine, role.id]))
                        }
                        className={`rounded-full px-2.5 py-0.5 text-[12px] ${on ? 'bg-[#0a7cff] text-white' : 'border border-ink/[0.1] text-neutral-500 hover:text-neutral-800'}`}
                      >
                        {role.label}
                      </button>
                    )
                  })}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

const GLOSSARY_LANGS = [
  ['vi', 'Tiếng Việt'],
  ['zh', '中文'],
  ['en', 'English'],
] as const

/**
 * The team's own words, such as job titles and document names, with the form
 * to use in each language. Translation, Ebox, and file summaries all follow
 * it, so one word always becomes the same word.
 */
function Glossary(props: { admin: boolean }) {
  const { t } = useTranslation()
  const [terms, setTerms] = useState<GlossaryTerm[] | null>(null)
  const [saved, setSaved] = useState('')
  const load = useCallback(() => {
    glossaryApi.get().then(
      (list) => {
        setTerms(list)
        setSaved(JSON.stringify(list))
      },
      (error: unknown) => toast.error(t(message(error)))
    )
  }, [t])
  useEffect(load, [load])
  if (!terms) return null
  const dirty = JSON.stringify(terms) !== saved
  const change = (index: number, update: Partial<GlossaryTerm>) =>
    setTerms((list) => list!.map((term, at) => (at === index ? { ...term, ...update } : term)))
  const save = async () => {
    try {
      const kept = terms.filter((term) => Object.values(term.forms).some((form) => form?.trim()))
      const next = await glossaryApi.set(kept)
      setTerms(next)
      setSaved(JSON.stringify(next))
      toast.success(t('Saved'))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  return (
    <Section
      title={t('Glossary')}
      description={t('Your team’s own words in each language, such as job titles and document names. Translation, Ebox, and file summaries always use these forms.')}
    >
      {terms.length === 0 && <p className='mb-2 text-[13px] text-neutral-500'>{t('No terms yet.')}</p>}
      {terms.length > 0 && (
        <div className='overflow-x-auto'>
          <table className='w-full min-w-[640px] text-[13px]'>
            <thead>
              <tr className='text-left text-[12px] text-neutral-500'>
                {GLOSSARY_LANGS.map(([code, name]) => (
                  <th key={code} className='pb-1 font-medium'>
                    {name}
                  </th>
                ))}
                <th className='pb-1 font-medium'>{t('Note')}</th>
                {props.admin && <th />}
              </tr>
            </thead>
            <tbody>
              {terms.map((term, index) => (
                <tr key={term.id ?? `new-${index}`} className='border-t border-ink/[0.06]'>
                  {GLOSSARY_LANGS.map(([code]) => (
                    <td key={code} className='py-1 pr-2'>
                      {props.admin ? (
                        <input
                          className='h-8 w-full rounded-lg border border-ink/[0.1] bg-surface px-2 outline-none focus:border-[#0a7cff]'
                          value={term.forms[code] ?? ''}
                          maxLength={80}
                          onChange={(event) => change(index, { forms: { ...term.forms, [code]: event.target.value } })}
                        />
                      ) : (
                        <span className='text-neutral-800'>{term.forms[code] ?? '—'}</span>
                      )}
                    </td>
                  ))}
                  <td className='w-[30%] py-1 pr-2'>
                    {props.admin ? (
                      <input
                        className='h-8 w-full rounded-lg border border-ink/[0.1] bg-surface px-2 outline-none focus:border-[#0a7cff]'
                        value={term.note}
                        title={term.note}
                        maxLength={200}
                        onChange={(event) => change(index, { note: event.target.value })}
                      />
                    ) : (
                      <span className='text-neutral-500'>{term.note}</span>
                    )}
                  </td>
                  {props.admin && (
                    <td className='py-1'>
                      <button
                        type='button'
                        aria-label={t('Remove {{name}}', { name: Object.values(term.forms).find(Boolean) ?? '' })}
                        onClick={() => setTerms((list) => list!.filter((_, at) => at !== index))}
                        className='rounded-full p-1.5 text-neutral-400 hover:bg-ink/[0.05] hover:text-rose-600'
                      >
                        <Trash size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {props.admin && (
        <div className='mt-3 flex gap-2'>
          <Button onClick={() => setTerms((list) => [...list!, { forms: {}, note: '' }])}>{t('Add term')}</Button>
          <Button variant='primary' disabled={!dirty} onClick={() => void save()}>
            {t('Save')}
          </Button>
        </div>
      )}
    </Section>
  )
}

/** Spaces archived by mistake come back here: their creator's own, or any for admins. */
function ArchivedSpaces(props: { onChanged: () => void }) {
  const { t } = useTranslation()
  const [spaces, setSpaces] = useState<Space[]>([])
  const load = useCallback(() => {
    spaceApi.archived().then(setSpaces, () => setSpaces([]))
  }, [])
  useEffect(load, [load])
  if (spaces.length === 0) return null
  const restore = async (id: string) => {
    try {
      await spaceApi.restore(id)
      load()
      props.onChanged()
      toast.success(t('Restored'))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  return (
    <Section title={t('Archived spaces')} description={t('Hidden from everyone. Restore one to bring back its tasks, files, and Box.')}>
      <ul className='divide-y divide-ink/[0.06]'>
        {spaces.map((space) => (
          <li key={space.id} className='flex items-center gap-3 py-2'>
            <span className='min-w-0 flex-1 truncate text-[14px] text-neutral-800'>{space.name}</span>
            <span className='shrink-0 text-[12px] text-neutral-500'>{formatTime(space.updated_at)}</span>
            <Button size='sm' className='shrink-0' onClick={() => void restore(space.id)}>
              {t('Restore')}
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function TeamPage(props: { me: Me; onBack: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const [workspace, setWorkspace] = useState<Workspace | null | undefined>(undefined)
  const [role, setRole] = useState<WorkspaceRole | ''>('')
  const [name, setName] = useState('')
  const [perUnit, setPerUnit] = useState(500000)
  const [mine, setMine] = useState({ limit: 0, used: 0 })

  const load = useCallback(() => {
    workspaceApi.self().then(
      (result) => {
        setWorkspace(result.workspace)
        setRole(result.role)
        setName(result.workspace?.name ?? '')
        if (result.quota_per_unit) setPerUnit(result.quota_per_unit)
        setMine({ limit: result.monthly_limit ?? 0, used: result.month_used ?? 0 })
      },
      (error: unknown) => toast.error(t(message(error)))
    )
  }, [t])
  useEffect(load, [load])

  const changed = () => {
    load()
    props.onChanged()
  }
  const admin = role === 'admin'

  const rename = async () => {
    try {
      await workspaceApi.rename(name)
      changed()
      toast.success(t('Saved'))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),2rem)] md:px-6'>
        <button type='button' onClick={props.onBack} className='flex items-center gap-1 text-[13px] text-neutral-500 hover:text-neutral-900'>
          <ArrowLeft size={14} />
          {t('Back to tasks')}
        </button>
        {workspace === undefined && <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>}
        {workspace === null &&
          (props.me.can_create_workspace ? (
            <CreateWorkspace onCreated={changed} />
          ) : (
            <Section title={t('Team')}>
              <p className='text-[14px] text-neutral-600'>{t('Ask your team’s admin for an invite link.')}</p>
            </Section>
          ))}
        {workspace && (
          <>
            <Section title={workspace.name} description={`${workspace.short_name}.you-box.com`}>
              {workspace.status !== 1 && (
                <p className='mb-3 rounded-xl bg-rose-50 px-3 py-2 text-[13px] text-rose-700'>
                  {t('BoxAI has disabled this team. Contact BoxAI support.')}
                </p>
              )}
              <div className='mb-4 grid grid-cols-2 gap-3'>
                <div className='rounded-xl bg-neutral-50 px-3 py-2'>
                  <p className='text-[12px] text-neutral-500'>{t('Team balance')}</p>
                  <p className={`text-[20px] font-semibold tabular-nums ${workspace.quota > 0 ? 'text-neutral-900' : 'text-rose-600'}`}>
                    {usd(workspace.quota, perUnit)}
                  </p>
                </div>
                <div className='rounded-xl bg-neutral-50 px-3 py-2'>
                  <p className='text-[12px] text-neutral-500'>{t('You this month')}</p>
                  <p className='text-[20px] font-semibold text-neutral-900 tabular-nums'>
                    {usd(mine.used, perUnit)}
                    {mine.limit > 0 && <span className='text-[13px] font-normal text-neutral-500'> / {usd(mine.limit, perUnit)}</span>}
                  </p>
                </div>
              </div>
              {workspace.quota <= 0 && (
                <p className='mb-3 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-800'>
                  {t('The team balance is used up, so Ebox cannot run. Contact BoxAI to top up.')}
                </p>
              )}
              {admin ? (
                <div className='flex items-end gap-2'>
                  <label className='grid flex-1 gap-1 text-[13px] text-neutral-600'>
                    {t('Team name')}
                    <input className={field} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
                  </label>
                  <Button disabled={!name.trim() || name === workspace.name} onClick={() => void rename()}>
                    {t('Save')}
                  </Button>
                </div>
              ) : (
                <p className='text-[13px] text-neutral-600'>{t('You are a member of this team.')}</p>
              )}
            </Section>
            <Members me={props.me} admin={admin} perUnit={perUnit} onLeft={changed} />
            <TeamRoles admin={admin} />
            <Glossary admin={admin} />
            <TeamWork me={props.me} admin={admin} />
            <ArchivedSpaces onChanged={props.onChanged} />
            {admin && <Invites />}
            {admin && <Usage perUnit={perUnit} />}
            {admin && <ServiceAccounts perUnit={perUnit} />}
            {admin && <Audit perUnit={perUnit} />}
          </>
        )}
      </div>
    </div>
  )
}
