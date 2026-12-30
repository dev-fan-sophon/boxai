import {
  ArrowLeft,
  At,
  Bell,
  Brain,
  CalendarCheck,
  CheckCircle,
  Kanban,
  BellSimpleZ,
  ChartDonut,
  Clock,
  Cpu,
  DeviceMobile,
  Fingerprint,
  Globe,
  Info,
  Keyboard,
  Monitor,
  Moon,
  PaintBrush,
  ShieldCheck,
  SignOut,
  Sparkle,
  Sun,
  Translate,
  User,
  Desktop,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { accountApi, api, LANGUAGE_NAMES, LANGUAGES, workspaceApi } from '../api'
import type { Account, Language, Me, Prefs, PushKind } from '../api'
import { applyLook } from '../appearance'
import { createPasskey } from '../passkey'
import { disablePush, enablePush, pushState } from '../push'
import type { PushState } from '../push'
import { chooseLanguage, useTranslated } from '../translation'
import { Group, Picker, Row, Segmented, Toggle } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { DevicesCard } from './devices'
import { PersonalMemory } from './memory'
import { nameColor } from './name-color'
import { SubtleNumber } from './subtle-number'

const ZONES = ['Asia/Ho_Chi_Minh', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/Paris', 'Europe/Moscow', 'America/New_York', 'UTC']
const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }))
const MODEL_HINTS: Record<string, string> = {
  'gpt-6.3-astra': 'Best for long, careful work',
  'glm-5.3-flash': 'Fast and inexpensive',
  'deepseek-v4.1-flash': 'Inexpensive everyday work',
}
const SECTIONS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'language', label: 'Language', icon: Translate },
  { id: 'memory', label: 'Personalized memory', icon: Brain },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'appearance', label: 'Appearance', icon: PaintBrush },
  { id: 'model', label: 'Default model', icon: Cpu },
  { id: 'usage', label: 'Usage', icon: ChartDonut },
  { id: 'computers', label: 'Computers', icon: Desktop },
  { id: 'security', label: 'Account and security', icon: ShieldCheck },
  { id: 'about', label: 'About', icon: Info },
] as const

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A ring that fills to `share` (0–1) on arrival; amber past 70%, red past 90%. */
function Ring(props: { share: number; children: ReactNode }) {
  const radius = 34
  const length = 2 * Math.PI * radius
  const tone = props.share > 0.9 ? '#f43f5e' : props.share > 0.7 ? '#f59e0b' : '#0a7cff'
  return (
    <div className='relative size-[88px] shrink-0'>
      <svg viewBox='0 0 80 80' className='size-full -rotate-90'>
        <circle cx='40' cy='40' r={radius} fill='none' strokeWidth='7' className='stroke-ink/[0.07]' />
        <circle
          cx='40'
          cy='40'
          r={radius}
          fill='none'
          strokeWidth='7'
          strokeLinecap='round'
          stroke={tone}
          strokeDasharray={length}
          strokeDashoffset={length * (1 - props.share)}
          className='settings-ring'
        />
      </svg>
      <div className='absolute inset-0 flex flex-col items-center justify-center text-center'>{props.children}</div>
    </div>
  )
}

export function SettingsPage(props: { me: Me; models: string[]; onPrefs: (prefs: Prefs) => void; onTeam: () => void; onBack: () => void }) {
  const { t } = useTranslation()
  const [prefs, setPrefs] = useState<Prefs>(() =>
    Object.assign({ theme: 'system', reduce_motion: false, compact: false, timezone: null, model: null }, props.me.prefs, {
      notify: Object.assign({ done: true, mention: true, box: true, due: true }, props.me.prefs.notify),
      quiet: Object.assign({ on: false, from: 22, to: 7 }, props.me.prefs.quiet),
    })
  )
  const [account, setAccount] = useState<Account | null>(null)
  const [name, setName] = useState('')
  const [push, setPush] = useState<PushState | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [passkey, setPasskey] = useState<boolean | null>(null)
  const [twoFactor, setTwoFactor] = useState<boolean | null>(null)
  const [usage, setUsage] = useState<{ used: number; limit: number; perUnit: number; team: number | null; days: number[] } | null>(null)
  const [active, setActive] = useState<string>('profile')
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    accountApi.self().then(
      (self) => {
        setAccount(self)
        setName(self.display_name || '')
      },
      () => setAccount(null)
    )
    accountApi.passkey().then((status) => setPasskey(status.enabled), () => setPasskey(null))
    accountApi.twoFactor().then((status) => setTwoFactor(status.enabled), () => setTwoFactor(null))
    void pushState().then(setPush, () => setPush('unsupported'))
    if (!props.me.workspace) return
    const admin = props.me.workspace.role === 'admin'
    void Promise.all([workspaceApi.self(), admin ? workspaceApi.usage(30).catch(() => null) : Promise.resolve(null)]).then(([self, history]) => {
      const perUnit = self.quota_per_unit || 500000
      const days = Array.from({ length: 30 }, () => 0)
      const start = history ? Date.parse(`${history.since}T00:00:00Z`) : 0
      for (const row of history?.rows ?? []) {
        if (row.user_id !== props.me.id) continue
        const index = Math.round((Date.parse(`${row.day}T00:00:00Z`) - start) / 86_400_000)
        if (index >= 0 && index < 30) days[index] += row.quota / perUnit
      }
      setUsage({ used: self.month_used ?? 0, limit: self.monthly_limit ?? 0, perUnit, team: admin && self.workspace ? self.workspace.quota : null, days })
    }, () => setUsage(null))
  }, [props.me])

  // The section on screen lights up in the nav.
  useEffect(() => {
    const root = scroller.current
    if (!root) return
    const observer = new IntersectionObserver(
      (entries) => {
        const shown = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (shown) setActive(shown.target.id.replace('settings-', ''))
      },
      { root, rootMargin: '0px 0px -60% 0px' }
    )
    for (const section of SECTIONS) {
      const element = document.getElementById(`settings-${section.id}`)
      if (element) observer.observe(element)
    }
    return () => observer.disconnect()
  }, [])

  const save = async (patch: Parameters<typeof api.setPrefs>[0]) => {
    const previous = prefs
    const next = { ...prefs, ...patch, notify: { ...prefs.notify, ...patch.notify }, quiet: { ...prefs.quiet, ...patch.quiet } } as Prefs
    setPrefs(next)
    if ('theme' in patch || 'compact' in patch || 'reduce_motion' in patch) applyLook(next)
    try {
      const saved = await api.setPrefs(patch)
      setPrefs(saved)
      props.onPrefs(saved)
    } catch (error) {
      setPrefs(previous)
      applyLook(previous)
      toast.error(t('Could not save your settings'), { description: t(message(error)) })
    }
  }

  const changePush = async (on: boolean) => {
    setPushBusy(true)
    try {
      setPush(on ? await enablePush() : await disablePush())
    } catch (error) {
      toast.error(t('Could not change notifications'), { description: t(message(error)) })
    } finally {
      setPushBusy(false)
    }
  }

  const testPush = async () => {
    try {
      const sent = await api.testPush(t('Notifications work.'))
      if (sent.devices > 0) toast.success(t('Sent to {{count}} device', { count: sent.devices }))
      else toast.error(t('No device got it. Turn notifications on first.'))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  const rename = async () => {
    const trimmed = name.trim()
    if (!account || trimmed === (account.display_name || '')) return
    try {
      await accountApi.rename(trimmed)
      setAccount({ ...account, display_name: trimmed })
      toast.success(t('Saved'))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  const addPasskey = async () => {
    try {
      await accountApi.passkeyFinish(await createPasskey(await accountApi.passkeyBegin()))
      setPasskey(true)
      toast.success(t('Passkey added'))
    } catch (error) {
      toast.error(t('Could not add a Passkey'), { description: t(message(error)) })
    }
  }

  const removePasskey = async () => {
    try {
      await accountApi.removePasskey()
      setPasskey(false)
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  const signOut = async () => {
    await accountApi.signOut().catch(() => undefined)
    window.location.assign('/sign-in?redirect=/ebox/')
  }

  const lang = prefs.lang ?? 'en'
  const demo = props.me.demo !== null
  const defaultModel = prefs.model && props.models.includes(prefs.model) ? prefs.model : (props.models[0] ?? null)
  const team = useTranslated(props.me.workspace?.name ?? '').text
  const deviceZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const pushOn = push === 'on'
  const dollars = (amount: number) => `$${amount.toFixed(2)}`
  const used = usage ? usage.used / usage.perUnit : 0
  const limit = usage && usage.limit > 0 ? usage.limit / usage.perUnit : 0
  const peak = usage ? Math.max(...usage.days, 0.0001) : 1
  const kinds: { kind: PushKind; label: string; hint: string; icon: ReactNode }[] = [
    { kind: 'done', label: t('A task finishes'), hint: t('Or stops to ask you something'), icon: <CheckCircle size={16} /> },
    { kind: 'mention', label: t('Someone mentions you'), hint: t('An @ in a task conversation'), icon: <At size={16} /> },
    { kind: 'box', label: t('Box changes'), hint: t('A task you follow moves or needs approval'), icon: <Kanban size={16} /> },
    { kind: 'due', label: t('Due dates'), hint: t('Reminders before and after a deadline'), icon: <CalendarCheck size={16} /> },
  ]

  return (
    <div ref={scroller} className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex w-full max-w-5xl gap-10 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),3rem)] md:px-8'>
        <nav aria-label={t('Settings')} className='sticky top-2 hidden h-fit w-48 shrink-0 md:block'>
          <button type='button' onClick={props.onBack} className='t-press mb-4 flex items-center gap-1.5 px-2 text-[13px] text-neutral-500 hover:text-neutral-900'>
            <ArrowLeft size={14} />
            {t('Back')}
          </button>
          <ul className='relative'>
            {SECTIONS.map((section) => {
              const Icon = section.icon
              return (
                <li key={section.id}>
                  <button
                    type='button'
                    aria-current={active === section.id ? 'true' : undefined}
                    onClick={() => document.getElementById(`settings-${section.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    className='t-hover flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-neutral-600 hover:bg-ink/[0.04] hover:text-neutral-900 aria-[current=true]:bg-ink/[0.06] aria-[current=true]:font-medium aria-[current=true]:text-neutral-900'
                  >
                    <Icon size={16} weight={active === section.id ? 'fill' : 'regular'} className='shrink-0' />
                    {t(section.label)}
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className='grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-8'>
          <header className='box-reveal flex items-center gap-4 pt-2'>
            <span className='flex size-14 shrink-0 items-center justify-center rounded-full text-[22px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(0,0,0,0.35)]' style={{ background: nameColor(props.me.id) }}>
              {(account?.display_name || props.me.username).slice(0, 1).toUpperCase()}
            </span>
            <div className='min-w-0'>
              <h1 className='truncate text-[24px] font-semibold tracking-[-0.02em] text-neutral-950'>{t('Settings')}</h1>
              <p className='truncate text-[13px] text-neutral-500'>
                {account?.display_name || props.me.username}
                {props.me.workspace && ` · ${team} · ${props.me.workspace.role === 'admin' ? t('Admin') : t('Member')}`}
              </p>
            </div>
          </header>

          <div id='settings-profile' className='scroll-mt-4'>
            <Group title={t('Profile')} description={t('Your teammates see this name and color everywhere in Ebox.')}>
              <Row stack='phone' icon={<User size={16} />} label={t('Display name')} hint={account ? `@${account.username}${account.email ? ` · ${account.email}` : ''}` : undefined}>
                <input
                  value={name}
                  maxLength={20}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => void rename()}
                  onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                  placeholder={props.me.username}
                  aria-label={t('Display name')}
                  className='h-9 w-44 rounded-full bg-ink/[0.05] px-3.5 text-[14px] text-neutral-900 outline-none focus:ring-2 focus:ring-[#0a7cff]/40'
                />
              </Row>
              <Row stack='phone' icon={<Clock size={16} />} label={t('Time zone')} hint={t('Due dates, the calendar, and quiet hours follow it.')}>
                <Picker
                  label={t('Time zone')}
                  value={prefs.timezone ?? ''}
                  onChange={(value) => void save({ timezone: value || null })}
                  options={[{ value: '', label: t('This device ({{zone}})', { zone: deviceZone }) }, ...ZONES.map((zone) => ({ value: zone, label: zone.replace('_', ' ') }))]}
                  className='w-52'
                />
              </Row>
            </Group>
          </div>

          <div id='settings-language' className='scroll-mt-4'>
            <Group title={t('Language and translation')} description={t('Messages, answers, and the Box show in your language. The original is what counts.')}>
              <Row icon={<Globe size={16} />} label={t('Language')}>
                <Picker
                  label={t('Language')}
                  value={lang}
                  onChange={(value) => {
                    if (!value) return
                    setPrefs({ ...prefs, lang: value as Language })
                    void chooseLanguage(value as Language, prefs.translate).catch((error: unknown) => toast.error(t('Could not save your language'), { description: t(message(error)) }))
                  }}
                  options={LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))}
                  className='w-40'
                />
              </Row>
              <Row icon={<Translate size={16} />} label={t('Translate teammates’ messages')} hint={t('Tap a translated text to read it as written.')}>
                <Toggle
                  label={t('Translate teammates’ messages')}
                  checked={prefs.translate}
                  onChange={(on) => {
                    setPrefs({ ...prefs, translate: on })
                    void chooseLanguage(lang, on).catch((error: unknown) => toast.error(t('Could not save your language'), { description: t(message(error)) }))
                  }}
                />
              </Row>
            </Group>
          </div>

          <div id='settings-memory' className='scroll-mt-4'>
            <Group title={t('Personalized memory')} description={t('Ebox keeps this in mind whenever it answers you. Your colleagues’ conversations stay as they are.')}>
              <PersonalMemory onTeam={props.onTeam} />
            </Group>
          </div>

          <div id='settings-notifications' className='scroll-mt-4'>
            <Group title={t('Notifications')} description={t('Pushes reach this device’s browser or the Ebox app on your home screen.')}>
              {push === 'needs-install' ? (
                <Row icon={<DeviceMobile size={16} />} label={t('Add Ebox to your Home Screen')} hint={t('To get notifications on iPhone, tap Share, then Add to Home Screen, and open Ebox from there.')} />
              ) : (
                <Row
                  icon={<Bell size={16} weight={pushOn ? 'fill' : 'regular'} />}
                  label={t('Notifications on this device')}
                  hint={push === 'denied' ? t('Notifications are blocked in your browser settings.') : push === 'unsupported' ? t('This browser cannot receive notifications.') : t('Get notified when a task finishes or needs your answer.')}
                >
                  <div className='flex items-center gap-2'>
                    {pushOn && (
                      <button type='button' onClick={() => void testPush()} className='t-press rounded-full bg-ink/[0.05] px-3 py-1.5 text-[12px] font-medium text-neutral-700 hover:bg-ink/[0.09]'>
                        {t('Send a test')}
                      </button>
                    )}
                    <Toggle label={t('Notifications')} checked={pushOn} disabled={pushBusy || push === 'denied' || push === 'unsupported' || push === null} onChange={(on) => void changePush(on)} />
                  </div>
                </Row>
              )}
              {kinds.map((item) => (
                <Row key={item.kind} icon={item.icon} label={item.label} hint={item.hint}>
                  <Toggle label={item.label} disabled={!pushOn} checked={prefs.notify[item.kind]} onChange={(on) => void save({ notify: { [item.kind]: on } })} />
                </Row>
              ))}
              <Row icon={<BellSimpleZ size={16} />} label={t('Quiet hours')} hint={prefs.quiet.on ? t('No pushes from {{from}} to {{to}}', { from: HOURS[prefs.quiet.from]!.label, to: HOURS[prefs.quiet.to]!.label }) : t('Pause pushes overnight')}>
                <Toggle label={t('Quiet hours')} checked={prefs.quiet.on} onChange={(on) => void save({ quiet: { on } })} />
              </Row>
              {prefs.quiet.on && (
                <div className='settings-expand flex flex-wrap items-center gap-2 px-4 pb-3.5 text-[13px] text-neutral-500'>
                  {t('From')}
                  <Picker label={t('From')} value={String(prefs.quiet.from)} onChange={(value) => value && void save({ quiet: { from: Number(value) } })} options={HOURS} className='w-28' />
                  {t('to')}
                  <Picker label={t('to')} value={String(prefs.quiet.to)} onChange={(value) => value && void save({ quiet: { to: Number(value) } })} options={HOURS} className='w-28' />
                </div>
              )}
            </Group>
          </div>

          <div id='settings-appearance' className='scroll-mt-4'>
            <Group title={t('Appearance')}>
              <Row icon={<PaintBrush size={16} />} label={t('Theme')} stack>
                <div className='grid grid-cols-3 gap-2.5'>
                  {(['light', 'dark', 'system'] as const).map((theme) => {
                    const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor
                    const chosen = prefs.theme === theme
                    return (
                      <button
                        key={theme}
                        type='button'
                        aria-pressed={chosen}
                        onClick={() => void save({ theme })}
                        className={`t-hover group rounded-2xl border-2 p-1.5 text-left ${chosen ? 'border-[#0a7cff]' : 'border-transparent hover:border-ink/[0.1]'}`}
                      >
                        <span data-theme={theme === 'system' ? undefined : theme} className={`block h-16 overflow-hidden rounded-xl border border-black/[0.08] ${theme === 'system' ? 'bg-[linear-gradient(105deg,#f4f4f6_50%,#0e0e10_50%)]' : 'bg-canvas'}`}>
                          {theme !== 'system' && (
                            <span className='flex h-full gap-1.5 p-2'>
                              <span className='w-1/4 rounded-md bg-surface' />
                              <span className='flex flex-1 flex-col gap-1.5'>
                                <span className='h-2 w-2/3 rounded-full bg-neutral-300' />
                                <span className='flex-1 rounded-md bg-surface' />
                              </span>
                            </span>
                          )}
                        </span>
                        <span className='mt-1.5 flex items-center gap-1.5 px-1 text-[12px] font-medium text-neutral-700'>
                          <Icon size={14} weight={chosen ? 'fill' : 'regular'} />
                          {theme === 'light' ? t('Light') : theme === 'dark' ? t('Dark') : t('Automatic')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </Row>
              <Row label={t('Density')} hint={t('Compact fits more rows on a screen.')}>
                <Segmented
                  label={t('Density')}
                  value={prefs.compact ? 'compact' : 'comfortable'}
                  onChange={(value) => void save({ compact: value === 'compact' })}
                  options={[
                    { value: 'comfortable', label: t('Comfortable') },
                    { value: 'compact', label: t('Compact') },
                  ]}
                />
              </Row>
              <Row label={t('Reduce motion')} hint={t('Things appear in place instead of moving.')}>
                <Toggle label={t('Reduce motion')} checked={prefs.reduce_motion} onChange={(on) => void save({ reduce_motion: on })} />
              </Row>
            </Group>
          </div>

          <div id='settings-model' className='scroll-mt-4'>
            <Group title={t('Default model')} description={t('New tasks start on it. You can still pick another in the message box.')}>
              <Row stack='phone' icon={<Sparkle size={16} />} label={t('Model')} hint={MODEL_HINTS[defaultModel ?? ''] ? t(MODEL_HINTS[defaultModel ?? '']!) : undefined}>
                <Picker
                  label={t('Default model')}
                  value={defaultModel}
                  onChange={(value) => value && void save({ model: value })}
                  options={props.models.map((model) => ({ value: model, label: model }))}
                  className='w-56'
                />
              </Row>
            </Group>
          </div>

          <div id='settings-usage' className='scroll-mt-4'>
            <Group title={t('Usage')} description={props.me.workspace ? t('What your work in {{team}} cost this month.', { team }) : undefined}>
              {usage ? (
                <div className='flex flex-wrap items-center gap-6 px-4 py-4'>
                  <Ring share={limit > 0 ? Math.min(1, used / limit) : 0}>
                    <SubtleNumber value={used} format={dollars} className='text-[15px] leading-none font-semibold text-neutral-950' />
                    <span className='mt-1 text-[10px] text-neutral-500'>{limit > 0 ? t('of {{limit}}', { limit: dollars(limit) }) : t('no limit')}</span>
                  </Ring>
                  <div className='min-w-0 flex-1'>
                    {usage.days.some((day) => day > 0) ? (
                      <>
                        <p className='text-[12px] text-neutral-500'>{t('Your last 30 days')}</p>
                        <div className='mt-2 flex h-16 items-end gap-[3px]' aria-hidden>
                          {usage.days.map((day, index) => (
                            <span
                              key={index}
                              className='settings-bar flex-1 rounded-t-[3px] bg-[#0a7cff]/70'
                              style={{ height: `${Math.max(day > 0 ? 6 : 2, (day / peak) * 100)}%`, opacity: day > 0 ? 1 : 0.25, ['--i' as string]: index }}
                            />
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className='text-[13px] text-neutral-500'>{limit > 0 ? t('{{left}} left this month', { left: dollars(Math.max(0, limit - used)) }) : t('Your team pays for your work; no monthly limit is set.')}</p>
                    )}
                    {usage.team !== null && (
                      <p className='mt-3 text-[12px] text-neutral-500'>
                        {t('Team balance')} <SubtleNumber value={usage.team / usage.perUnit} format={dollars} className='font-semibold text-neutral-900' />
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className='flex items-center gap-6 px-4 py-4'>
                  <span className='skeleton size-[88px] rounded-full' />
                  <span className='skeleton h-16 flex-1 rounded-xl' />
                </div>
              )}
            </Group>
          </div>

          <div id='settings-computers' className='scroll-mt-4'>
            <DevicesCard />
          </div>

          <div id='settings-security' className='scroll-mt-4'>
            <Group title={t('Account and security')} description={demo ? t('The demo has no accounts: you are one of its three people.') : t('Your BoxAI account signs you in to Ebox.')}>
              {!demo && <Row icon={<Fingerprint size={16} />} label='Passkey' hint={passkey ? t('Sign in with Face ID, Touch ID, or your device PIN.') : t('Sign in without a password on this device.')}>
                {passkey === null ? (
                  <span className='skeleton h-8 w-20 rounded-full' />
                ) : passkey ? (
                  <button type='button' onClick={() => void removePasskey()} className='t-press rounded-full bg-ink/[0.05] px-3.5 py-1.5 text-[13px] font-medium text-rose-600 hover:bg-ink/[0.09]'>
                    {t('Remove')}
                  </button>
                ) : (
                  <button type='button' onClick={() => void addPasskey()} className='t-press rounded-full bg-[#0a7cff] px-3.5 py-1.5 text-[13px] font-medium text-white hover:brightness-110'>
                    {t('Add')}
                  </button>
                )}
              </Row>}
              {!demo && <Row icon={<ShieldCheck size={16} />} label={t('Two-step verification')} hint={twoFactor ? t('On: sign-in asks for a code from your app.') : t('Off. Turn it on in your BoxAI account.')}>
                <a href='/profile?tab=security' className='t-press rounded-full bg-ink/[0.05] px-3.5 py-1.5 text-[13px] font-medium text-neutral-700 hover:bg-ink/[0.09]'>
                  {twoFactor ? t('Manage') : t('Turn on')}
                </a>
              </Row>}
              <Row icon={<SignOut size={16} />} label={demo ? t('Leave the demo') : t('Sign out')} hint={demo ? t('This browser will need the access code again.') : t('Signs you out of BoxAI on this browser.')}>
                <button type='button' onClick={() => void signOut()} className='t-press rounded-full bg-ink/[0.05] px-3.5 py-1.5 text-[13px] font-medium text-neutral-700 hover:bg-ink/[0.09]'>
                  {demo ? t('Leave the demo') : t('Sign out')}
                </button>
              </Row>
            </Group>
          </div>

          <div id='settings-about' className='scroll-mt-4'>
            <Group title={t('About')}>
              <Row icon={<Keyboard size={16} />} label={t('Shortcuts')} stack>
                <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]'>
                  {[
                    ['Enter', t('Send')],
                    ['Shift + Enter', t('New line')],
                    ['@', t('Message a teammate; add @Ebox to include Ebox')],
                    ['Esc', t('Close a task card or dialog')],
                  ].map(([key, what]) => (
                    <div key={key} className='contents'>
                      <dt>
                        <kbd className='rounded-md border border-ink/[0.1] bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-neutral-700'>{key}</kbd>
                      </dt>
                      <dd className='text-neutral-600'>{what}</dd>
                    </div>
                  ))}
                </dl>
              </Row>
              <Row icon={<img src='/ebox/logo.png' alt='' className='size-5 rounded' />} label='Ebox' hint={t('The enterprise edition of BoxAI')}>
                <a href='/' className='text-[13px] font-medium text-[#0a7cff]'>
                  you-box.com
                </a>
              </Row>
            </Group>
          </div>
        </div>
      </div>
    </div>
  )
}
