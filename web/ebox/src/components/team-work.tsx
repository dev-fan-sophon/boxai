import { Hourglass, ArrowRight, ArrowsLeftRight, CalendarBlank, Check, CheckCircle, Crown, IdentificationBadge, ListChecks, Plus, Trash, UserSwitch, X } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { teamWorkApi, workspaceApi } from '../api'
import type { Delegation, Handover, HandoverItem, Me, WorkCalendar, WorkspaceMember } from '../api'
import { formatDay } from '../format'
import { useTranslatedMap } from '../translation'
import { Avatar } from './avatar'
import { Button } from './button'
import { DateField, Picker, Toggle } from './controls'
import { daysUntil } from './file-kinds'
import { SubtleNumber } from './subtle-number'
import { TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const nameOf = (member: WorkspaceMember) => member.display_name || member.username

function Section(props: { icon: Icon; tone: string; title: string; description: string; action?: ReactNode; children: ReactNode }) {
  const Glyph = props.icon
  return (
    <section className='rounded-2xl border border-ink/[0.07] bg-surface/80 p-4 md:p-5'>
      <header className='flex items-start gap-3'>
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${props.tone}`}>
          <Glyph size={16} weight='duotone' />
        </span>
        <div className='min-w-0 flex-1'>
          <h2 className='text-[15px] font-semibold text-neutral-900'>{props.title}</h2>
          <p className='mt-0.5 text-[13px] text-neutral-500'>{props.description}</p>
        </div>
        {props.action}
      </header>
      <div className='mt-4'>{props.children}</div>
    </section>
  )
}

const KIND_LOOKS: Record<HandoverItem['kind'], { icon: Icon; tone: string; label: string }> = {
  task: { icon: ListChecks, tone: 'bg-sky-100 text-sky-700', label: 'Open tasks' },
  box_role: { icon: IdentificationBadge, tone: 'bg-violet-100 text-violet-700', label: 'Box roles' },
  team_role: { icon: IdentificationBadge, tone: 'bg-violet-100 text-violet-700', label: 'Team roles' },
  space: { icon: Crown, tone: 'bg-amber-100 text-amber-700', label: 'Spaces they manage' },
  stand_in: { icon: UserSwitch, tone: 'bg-teal-100 text-teal-700', label: 'Stands in for' },
}

/** One handover: a progress ring, then the items grouped by kind, each with its successor and state. */
function HandoverCard(props: { handover: Handover; me: Me; admin: boolean; team: WorkspaceMember[]; onChanged: () => void }) {
  const { t } = useTranslation()
  const { handover } = props
  const [chosen, setChosen] = useState<number[]>([])
  const [to, setTo] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const runs = props.admin || handover.from_id === props.me.id
  const total = handover.items.length
  const accepted = handover.items.filter((item) => item.state === 'accepted').length
  const sent = handover.items.filter((item) => item.state === 'sent').length
  const mine = handover.items.filter((item) => item.state === 'sent' && item.to_id === props.me.id)
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      setChosen([])
      setNote('')
      props.onChanged()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const r = 20
  const c = 2 * Math.PI * r
  const groups = (Object.keys(KIND_LOOKS) as HandoverItem['kind'][]).map((kind) => ({ kind, items: handover.items.filter((item) => item.kind === kind) })).filter((group) => group.items.length > 0)
  return (
    <div className='box-reveal overflow-hidden rounded-2xl border border-ink/[0.07] bg-surface'>
      <div className='flex items-center gap-4 border-b border-ink/[0.05] p-4'>
        <div className='relative size-12 shrink-0'>
          <svg viewBox='0 0 48 48' className='size-12 -rotate-90' aria-hidden>
            <circle cx={24} cy={24} r={r} className='fill-none stroke-ink/[0.07]' strokeWidth={4} />
            <circle cx={24} cy={24} r={r} className='box-ring fill-none stroke-amber-400' strokeWidth={4} strokeLinecap='round' strokeDasharray={c} strokeDashoffset={c * (1 - (accepted + sent) / Math.max(1, total))} />
            <circle cx={24} cy={24} r={r} className='box-ring fill-none stroke-emerald-500' strokeWidth={4} strokeLinecap='round' strokeDasharray={c} strokeDashoffset={c * (1 - accepted / Math.max(1, total))} />
          </svg>
          <span className='absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-neutral-800 tabular-nums'>
            <SubtleNumber value={accepted} format={(value) => `${value}/${total}`} />
          </span>
        </div>
        <Avatar id={handover.from_id} name={handover.from_name} size='md' ring={false} />
        <div className='min-w-0 flex-1'>
          <p className='truncate text-[14px] font-semibold text-neutral-900'>{t('{{name}}’s work', { name: handover.from_name })}</p>
          <p className='truncate text-[12px] text-neutral-500'>
            {handover.reason ? <TranslatedText text={handover.reason} /> : t('Handover')} · {handover.created_by_name}
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${handover.state === 'closed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
          {handover.state === 'closed' ? t('Done') : t('In progress')}
        </span>
      </div>

      {mine.length > 0 && (
        <div className='flex flex-wrap items-center gap-2 bg-[#0a7cff]/[0.06] px-4 py-3 text-[13px]'>
          <ArrowsLeftRight size={16} className='text-[#0a7cff]' />
          <span className='flex-1 text-neutral-800'>{t('{{count}} items wait for you to take over', { count: mine.length })}</span>
          <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => teamWorkApi.answer(handover.id, mine.map((item) => item.id), true))}>
            {t('Take over all')}
          </Button>
        </div>
      )}

      <div className='grid gap-4 p-4'>
        {total === 0 && <p className='text-[13px] text-neutral-400'>{t('Nothing to hand over.')}</p>}
        {groups.map((group) => {
          const look = KIND_LOOKS[group.kind]
          const Glyph = look.icon
          return (
            <div key={group.kind}>
              <p className='mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-neutral-500'>
                <span className={`flex size-5 items-center justify-center rounded-md ${look.tone}`}>
                  <Glyph size={12} weight='bold' />
                </span>
                {t(look.label)}
                <SubtleNumber value={group.items.length} className='font-normal text-neutral-400' />
              </p>
              <ul className='grid gap-1.5'>
                {group.items.map((item) => {
                  const selectable = runs && item.state !== 'accepted' && handover.state === 'open'
                  const picked = chosen.includes(item.id)
                  return (
                    <li key={item.id}>
                      <div
                        className={`t-hover flex items-center gap-3 rounded-xl px-3 py-2 ring-1 ${picked ? 'bg-[#0a7cff]/[0.05] ring-[#0a7cff]/40' : item.state === 'accepted' ? 'bg-emerald-50/50 ring-emerald-100' : 'ring-ink/[0.06]'}`}
                      >
                        {selectable ? (
                          <button
                            type='button'
                            aria-pressed={picked}
                            aria-label={t('Choose')}
                            onClick={() => setChosen((list) => (picked ? list.filter((id) => id !== item.id) : [...list, item.id]))}
                            className={`flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors ${picked ? 'border-[#0a7cff] bg-[#0a7cff] text-white' : 'border-ink/[0.2]'}`}
                          >
                            {picked && <Check size={12} weight='bold' />}
                          </button>
                        ) : item.state === 'accepted' ? (
                          <CheckCircle size={20} weight='fill' className='shrink-0 text-emerald-500' />
                        ) : (
                          <Hourglass size={20} weight='duotone' className='shrink-0 text-amber-500' />
                        )}
                        <div className='min-w-0 flex-1'>
                          <p className='truncate text-[13px] font-medium text-neutral-900'>
                            <TranslatedText text={item.title} />
                          </p>
                          {(item.space_name || item.note) && (
                            <p className='truncate text-[11px] text-neutral-500'>
                              {item.space_name && <TranslatedText text={item.space_name} />}
                              {item.space_name && item.note && ' · '}
                              {item.note && <TranslatedText text={item.note} />}
                            </p>
                          )}
                        </div>
                        {item.to_name ? (
                          <span className='flex shrink-0 items-center gap-1.5 text-[12px] text-neutral-600'>
                            <ArrowRight size={12} className='text-neutral-400' />
                            <Avatar id={item.to_id!} name={item.to_name} size='xs' ring={false} />
                            <span className='hidden max-w-24 truncate sm:inline'>{item.to_name}</span>
                          </span>
                        ) : (
                          <span className='shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-500'>{t('No successor yet')}</span>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}

        {runs && handover.state === 'open' && chosen.length > 0 && (
          <div className='box-reveal grid gap-2 rounded-2xl bg-neutral-50 p-3'>
            <p className='text-[12px] font-medium text-neutral-600'>{t('{{count}} chosen: who takes them over?', { count: chosen.length })}</p>
            <div className='flex flex-wrap gap-2'>
              <Picker
                label={t('Successor')}
                className='min-w-44 flex-1'
                value={to}
                placeholder={t('Choose a person')}
                onChange={setTo}
                options={props.team.filter((member) => member.user_id !== handover.from_id).map((member) => ({ value: String(member.user_id), label: nameOf(member) }))}
              />
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={t('Where it stands (optional)')}
                className='h-9 min-w-44 flex-[2] rounded-full bg-surface px-3.5 text-[13px] ring-1 ring-ink/[0.08] outline-none focus:ring-[#0a7cff]'
              />
              <Button variant='primary' size='sm' disabled={busy || !to} onClick={() => void run(() => teamWorkApi.assign(handover.id, chosen, Number(to), note || undefined))}>
                {t('Send')}
              </Button>
            </div>
          </div>
        )}
        {props.admin && handover.state === 'open' && (
          <button type='button' className='justify-self-start text-[12px] text-neutral-400 hover:text-rose-600' onClick={() => void run(() => teamWorkApi.close(handover.id))}>
            {t('Close with items left open')}
          </button>
        )}
      </div>
    </div>
  )
}

export function Handovers(props: { me: Me; admin: boolean; team: WorkspaceMember[] }) {
  const { t } = useTranslation()
  const [list, setList] = useState<Handover[]>([])
  const [who, setWho] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => teamWorkApi.handovers().then(setList, () => setList([])), [])
  useEffect(() => void load(), [load])
  const start = async () => {
    setBusy(true)
    try {
      await teamWorkApi.startHandover(props.admin && who ? Number(who) : undefined, reason)
      setReason('')
      setWho(null)
      await load()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section
      icon={ArrowsLeftRight}
      tone='bg-amber-100 text-amber-700'
      title={t('Handover')}
      description={t('When someone leaves or changes jobs, list everything they hold and pass it on item by item. Nothing moves until the successor accepts it.')}
    >
      <div className='grid gap-3'>
        <div className='flex flex-wrap gap-2'>
          {props.admin && (
            <Picker
              label={t('Whose work')}
              className='min-w-44 flex-1'
              value={who}
              placeholder={t('My own work')}
              onChange={setWho}
              options={props.team.map((member) => ({ value: String(member.user_id), label: nameOf(member) }))}
            />
          )}
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('Reason, such as leaving on 31/12')}
            className='h-9 min-w-44 flex-[2] rounded-full bg-ink/[0.05] px-3.5 text-[13px] outline-none focus:ring-2 focus:ring-[#0a7cff]/40'
          />
          <Button size='sm' disabled={busy} onClick={() => void start()}>
            <Plus size={12} weight='bold' />
            {t('Start a handover')}
          </Button>
        </div>
        {list.map((handover) => (
          <HandoverCard key={handover.id} handover={handover} me={props.me} admin={props.admin} team={props.team} onChanged={() => void load()} />
        ))}
      </div>
    </Section>
  )
}

/** Stand-ins as bars on a four-week strip from today, so overlaps and gaps show at once. */
export function StandIns(props: { me: Me; admin: boolean; team: WorkspaceMember[] }) {
  const { t } = useTranslation()
  const [data, setData] = useState<{ delegations: Delegation[]; standing_in_for: { id: number; name: string }[] }>({ delegations: [], standing_in_for: [] })
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [starts, setStarts] = useState('')
  const [ends, setEnds] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => teamWorkApi.delegations().then(setData, () => undefined), [])
  useEffect(() => void load(), [load])
  const add = async () => {
    setBusy(true)
    try {
      await teamWorkApi.addDelegation({ ...(props.admin && from ? { from_id: Number(from) } : {}), to_id: Number(to), starts, ends, note: '' })
      setTo(null)
      setStarts('')
      setEnds('')
      await load()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const span = 28
  const at = (day: string) => Math.min(span, Math.max(0, daysUntil(day)))
  return (
    <Section
      icon={UserSwitch}
      tone='bg-violet-100 text-violet-700'
      title={t('Stand-ins')}
      description={t('While someone is away, their stand-in can take their approvals in every Space. Each action is marked “for” them.')}
    >
      {data.standing_in_for.length > 0 && (
        <p className='mb-3 flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-[13px] text-violet-800'>
          <UserSwitch size={14} />
          {t('Today you stand in for {{names}}', { names: data.standing_in_for.map((person) => person.name).join(', ') })}
        </p>
      )}
      {data.delegations.length > 0 && (
        <div className='mb-4'>
          <div className='mb-1 flex justify-between text-[11px] text-neutral-400 tabular-nums'>
            <span>{t('Today')}</span>
            <span>+7</span>
            <span>+14</span>
            <span>+21</span>
            <span>+28</span>
          </div>
          <ul className='grid gap-1.5'>
            {data.delegations.map((item) => {
              const left = (at(item.starts) / span) * 100
              const width = Math.max(3, ((at(item.ends) - at(item.starts) + 1) / span) * 100)
              const removable = props.admin || item.from_id === props.me.id || item.to_id === props.me.id
              return (
                <li key={item.id} className='grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-3'>
                  <span className='flex min-w-0 items-center gap-1 text-[12px]'>
                    <Avatar id={item.from_id} name={item.from_name} size='xs' ring={false} />
                    <ArrowRight size={12} className='shrink-0 text-neutral-400' />
                    <Avatar id={item.to_id} name={item.to_name} size='xs' ring={false} />
                    <span className='truncate text-neutral-700'>{item.to_name}</span>
                  </span>
                  <span className='relative h-6 rounded-lg bg-ink/[0.04]'>
                    <span
                      className='box-bar absolute inset-y-1 rounded-md bg-violet-400/80'
                      style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%` }}
                      title={`${formatDay(item.starts)} – ${formatDay(item.ends)}`}
                    />
                  </span>
                  {removable ? (
                    <button type='button' aria-label={t('End')} onClick={() => void teamWorkApi.endDelegation(item.id).then(load)} className='rounded-full p-1 text-neutral-400 hover:bg-ink/[0.05] hover:text-rose-600'>
                      <X size={13} />
                    </button>
                  ) : (
                    <span />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className='grid gap-2 rounded-2xl bg-neutral-50 p-3 sm:grid-cols-2'>
        {props.admin && (
          <Picker
            label={t('Who is away')}
            value={from}
            placeholder={t('Me')}
            onChange={setFrom}
            options={props.team.map((member) => ({ value: String(member.user_id), label: nameOf(member) }))}
          />
        )}
        <Picker
          label={t('Stand-in')}
          value={to}
          placeholder={t('Choose the stand-in')}
          onChange={setTo}
          options={props.team.map((member) => ({ value: String(member.user_id), label: nameOf(member) }))}
        />
        <DateField label={t('From')} value={starts} onChange={setStarts} />
        <DateField label={t('Until')} value={ends} onChange={setEnds} />
        <Button size='sm' variant='primary' className='sm:col-span-2' disabled={busy || !to || !starts || !ends} onClick={() => void add()}>
          {t('Set stand-in')}
        </Button>
      </div>
    </Section>
  )
}

/** The working calendar as a year of months: weekends grey, holidays marked, so a time limit's days are visible. */
export function WorkCalendarSection(props: { admin: boolean }) {
  const { t, i18n } = useTranslation()
  const [calendar, setCalendar] = useState<WorkCalendar | null>(null)
  const [year, setYear] = useState(new Date().getFullYear())
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  useEffect(() => {
    teamWorkApi.calendar().then(setCalendar, () => undefined)
  }, [])
  const tr = useTranslatedMap(calendar?.holidays.map((day) => day.name) ?? [])
  if (!calendar) return null
  const save = async (next: WorkCalendar) => {
    try {
      setCalendar(await teamWorkApi.setCalendar(next))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const holidays = new Map(calendar.holidays.map((day) => [day.date, tr(day.name)]))
  const months = Array.from({ length: 12 }, (_, month) => month)
  const inYear = calendar.holidays.filter((day) => day.date.startsWith(String(year)))
  return (
    <Section
      icon={CalendarBlank}
      tone='bg-emerald-100 text-emerald-700'
      title={t('Working calendar')}
      description={t('Stage time limits count working days on this calendar, so Tết and public holidays never make a request late.')}
      action={
        <span className='flex items-center gap-1'>
          <Button size='sm' onClick={() => setYear(year - 1)}>{year - 1}</Button>
          <Button size='sm' onClick={() => setYear(year + 1)}>{year + 1}</Button>
        </span>
      }
    >
      <div className='mb-3 flex flex-wrap items-center gap-4 text-[12px] text-neutral-600'>
        <span className='text-[15px] font-semibold text-neutral-900 tabular-nums'>{year}</span>
        <span className='flex items-center gap-1.5'><span className='size-2.5 rounded-sm bg-rose-400' />{t('{{count}} holidays', { count: inYear.length })}</span>
        <span className='flex items-center gap-1.5'><span className='size-2.5 rounded-sm bg-ink/[0.08]' />{t('Weekend')}</span>
        <label className='ml-auto flex items-center gap-2'>
          {t('Saturday is a working day')}
          <Toggle label={t('Saturday is a working day')} checked={calendar.saturday} disabled={!props.admin} onChange={(on) => void save({ ...calendar, saturday: on })} />
        </label>
      </div>
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'>
        {months.map((month) => {
          const first = new Date(Date.UTC(year, month, 1))
          const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
          const offset = (first.getUTCDay() + 6) % 7
          return (
            <div key={month}>
              <p className='mb-1 text-[11px] font-medium text-neutral-500'>{first.toLocaleDateString(i18n.language, { month: 'short', timeZone: 'UTC' })}</p>
              <div className='grid grid-cols-7 gap-[2px]'>
                {Array.from({ length: offset }, (_, index) => <span key={`o${index}`} />)}
                {Array.from({ length: days }, (_, index) => {
                  const day = `${year}-${String(month + 1).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`
                  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
                  const holiday = holidays.get(day)
                  const weekend = weekday === 0 || (weekday === 6 && !calendar.saturday)
                  return (
                    <span
                      key={day}
                      title={holiday ? `${formatDay(day)} · ${holiday}` : formatDay(day)}
                      className={`aspect-square rounded-[3px] ${holiday !== undefined ? 'bg-rose-400' : weekend ? 'bg-ink/[0.08]' : 'bg-emerald-100/70'}`}
                    />
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <ul className='mt-4 flex flex-wrap gap-1.5'>
        {inYear.map((day) => (
          <li key={day.date} className='flex items-center gap-1 rounded-full bg-rose-50 py-0.5 pr-1 pl-2.5 text-[12px] text-rose-800'>
            <span className='tabular-nums'>{formatDay(day.date)}</span>
            {day.name && <span className='text-rose-600'>· {tr(day.name)}</span>}
            {props.admin && (
              <button type='button' aria-label={t('Remove')} className='rounded-full p-0.5 hover:bg-rose-100' onClick={() => void save({ ...calendar, holidays: calendar.holidays.filter((item) => item.date !== day.date) })}>
                <Trash size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {props.admin && (
        <div className='mt-3 flex flex-wrap items-center gap-2'>
          <DateField label={t('Holiday')} value={date} onChange={setDate} />
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Name, such as Tết')}
            className='h-9 min-w-40 flex-1 rounded-full bg-ink/[0.05] px-3.5 text-[13px] outline-none focus:ring-2 focus:ring-[#0a7cff]/40'
          />
          <Button
            size='sm'
            disabled={!date}
            onClick={() => {
              void save({ ...calendar, holidays: [...calendar.holidays.filter((item) => item.date !== date), { date, name }] })
              setDate('')
              setName('')
            }}
          >
            <Plus size={12} weight='bold' />
            {t('Add holiday')}
          </Button>
        </div>
      )}
    </Section>
  )
}

/** The team's members, loaded once for the three sections above. */
export function TeamWork(props: { me: Me; admin: boolean }) {
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  useEffect(() => {
    workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [])
  return (
    <>
      <Handovers me={props.me} admin={props.admin} team={team} />
      <StandIns me={props.me} admin={props.admin} team={team} />
      <WorkCalendarSection admin={props.admin} />
    </>
  )
}
