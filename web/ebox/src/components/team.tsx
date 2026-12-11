import { ArrowLeft, Copy, Trash } from '@phosphor-icons/react'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { inviteLink, workspaceApi } from '../api'
import type { Me, Workspace, WorkspaceAuditEvent, WorkspaceInvite, WorkspaceMember, WorkspaceRole } from '../api'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'

const field =
  'h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function date(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString()
}

function Section(props: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className='rounded-2xl border border-black/[0.07] bg-white/80 p-4 md:p-5'>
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

function Members(props: { me: Me; admin: boolean; onLeft: () => void }) {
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
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  return (
    <Section title={t('Members')}>
      <ul className='divide-y divide-black/[0.06]'>
        {members.map((member) => {
          const self = member.user_id === props.me.id
          return (
            <li key={member.user_id} className='flex flex-wrap items-center gap-3 py-2.5'>
              <div className='min-w-0 flex-1'>
                <p className='truncate text-[14px] text-neutral-900'>
                  {member.display_name || member.username}
                  {self && <span className='ml-1 text-neutral-500'>({t('you')})</span>}
                </p>
                <p className='truncate text-[12px] text-neutral-500'>{member.email || member.username}</p>
              </div>
              {props.admin && !self ? (
                <select
                  aria-label={t('Role')}
                  className='h-8 rounded-lg border border-black/[0.1] bg-white px-2 text-[13px]'
                  value={member.role}
                  onChange={(event) =>
                    void run(() => workspaceApi.setRole(member.user_id, event.target.value as WorkspaceRole))
                  }
                >
                  <option value='member'>{t('Member')}</option>
                  <option value='admin'>{t('Admin')}</option>
                </select>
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
  const [maxUses, setMaxUses] = useState(50)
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
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Role')}
          <select className={`${field} w-32`} value={role} onChange={(event) => setRole(event.target.value as WorkspaceRole)}>
            <option value='member'>{t('Member')}</option>
            <option value='admin'>{t('Admin')}</option>
          </select>
        </label>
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
          <QRCodeSVG value={link} size={128} className='shrink-0 rounded-lg bg-white p-2' />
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
        <ul className='mt-4 divide-y divide-black/[0.06]'>
          {invites.map((invite) => (
            <li key={invite.id} className='flex items-center gap-3 py-2 text-[13px] text-neutral-700'>
              <span className='flex-1'>
                {invite.role === 'admin' ? t('Admin') : t('Member')} · {t('{{used}} of {{max}} used', { used: invite.uses, max: invite.max_uses })} ·{' '}
                {t('expires {{date}}', { date: date(invite.expires_at) })}
              </span>
              <button
                type='button'
                aria-label={t('Revoke link')}
                className='rounded-full p-1.5 text-neutral-500 hover:bg-black/[0.05] hover:text-rose-600'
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

function Audit() {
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
        <ul className='divide-y divide-black/[0.06] text-[13px]'>
          {events.map((event) => (
            <li key={event.id} className='flex flex-wrap gap-x-3 py-2'>
              <span className='text-neutral-500 tabular-nums'>{date(event.created_at)}</span>
              <span className='text-neutral-900'>{event.actor_username || `#${event.actor_user_id}`}</span>
              <span className='font-mono text-neutral-700'>{event.action}</span>
              {event.detail && <span className='text-neutral-500'>{event.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** The team page at /ebox/team: create a team, or manage the one you are in. */
export function TeamPage(props: { me: Me; onBack: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const [workspace, setWorkspace] = useState<Workspace | null | undefined>(undefined)
  const [role, setRole] = useState<WorkspaceRole | ''>('')
  const [name, setName] = useState('')

  const load = useCallback(() => {
    workspaceApi.self().then(
      (result) => {
        setWorkspace(result.workspace)
        setRole(result.role)
        setName(result.workspace?.name ?? '')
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
      <div className='mx-auto grid w-full max-w-3xl gap-4 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),2rem)] md:px-6'>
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
            <Members me={props.me} admin={admin} onLeft={changed} />
            {admin && <Invites />}
            {admin && <Audit />}
          </>
        )}
      </div>
    </div>
  )
}
