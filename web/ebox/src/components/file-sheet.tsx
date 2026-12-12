import { ArrowRight, Buildings, LockSimple, SealCheck, Translate, UsersThree, CalendarPlus, Check, Coins, DownloadSimple, ListChecks, Trash, WarningCircle } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { spaceApi, spaceFileUrl, teamRolesApi } from '../api'
import type { SpaceDetail, SpaceFile, TeamRole } from '../api'
import { formatDay, formatTime } from '../format'
import { Avatar } from './avatar'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { DateField, Picker } from './controls'
import { Countdown, daysUntil, KINDS, KindTile, leaf, size } from './file-kinds'
import { Sheet } from './sheet'
import { Translatable, TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

function Section(props: { icon?: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className='grid gap-2'>
      <h3 className='flex items-center gap-1.5 text-[12px] font-semibold tracking-[0.04em] text-neutral-500 uppercase'>
        {props.icon}
        {props.title}
      </h3>
      {props.children}
    </section>
  )
}

/** One document opened beside the folder: what it is, what to check, its dates on a line, and how it changed. */
export function FileSheet(props: {
  space: SpaceDetail
  file: SpaceFile
  files: SpaceFile[]
  model: string
  onClose: () => void
  onChanged: () => void
  /** Offered to its uploader and the Space's managers. */
  onDelete?: () => void
}) {
  const { t, i18n } = useTranslation()
  const { file } = props
  const facts = file.facts
  const [versions, setVersions] = useState<SpaceFile[]>([])
  const [busy, setBusy] = useState(false)
  const [tracked, setTracked] = useState<string[]>([])
  const [replacement, setReplacement] = useState('')
  const writer = props.space.role !== 'viewer'
  const [roles, setRoles] = useState<TeamRole[]>([])
  useEffect(() => {
    if (props.space.can_manage) teamRolesApi.get(i18n.language.startsWith('vi') ? 'vi' : 'en').then((data) => setRoles(data.roles), () => setRoles([]))
  }, [props.space.can_manage, i18n.language])
  useEffect(() => {
    spaceApi.versions(props.space.id, file.id).then(setVersions, () => setVersions([]))
  }, [props.space.id, file.id, file.version])
  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) toast.success(done)
      window.dispatchEvent(new Event(SPACE_CHANGED))
      props.onChanged()
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    } finally {
      setBusy(false)
    }
  }
  const others = props.files.filter((other) => other.path !== file.path && other.state === 'active')
  const dates = [...(facts?.due_dates ?? [])].sort((a, b) => a.date.localeCompare(b.date))
  const nextIndex = dates.findIndex((item) => daysUntil(item.date) >= 0)
  const kind = KINDS[facts?.kind ?? 'other']

  return (
    <Sheet label={leaf(file.path)} onClose={props.onClose} wide>
      <div className='grid gap-6 px-5 pb-8'>
        <header className='flex items-start gap-3.5 pr-8'>
          <KindTile kind={facts?.kind} size='lg' />
          <div className='min-w-0 flex-1'>
            <p className='flex items-center gap-1.5 text-[12px] font-medium text-neutral-500'>
              {t(kind.label)}
              <span className='text-neutral-300'>·</span>v{file.version}
              <span className='text-neutral-300'>·</span>
              {size(file.size)}
            </p>
            <h2 className='mt-0.5 text-[18px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>
              {facts?.headline ? <TranslatedText text={facts.headline} /> : leaf(file.path)}
            </h2>
            <p className='mt-0.5 truncate text-[12px] text-neutral-500'>{file.path}</p>
          </div>
        </header>

        <div className='-mt-3 flex flex-wrap items-center gap-2'>
          <a
            href={spaceFileUrl(props.space.id, file.id)}
            className='inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-ink/[0.1] px-3 text-[13px] font-medium text-neutral-800 transition-transform hover:bg-ink/[0.03] active:scale-[0.97]'
          >
            <DownloadSimple size={14} weight='bold' />
            {t('Download')}
          </a>
          {props.onDelete && (
            <button
              type='button'
              onClick={props.onDelete}
              className='inline-flex min-h-8 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-neutral-500 transition-[background-color,color,transform] hover:bg-rose-50 hover:text-rose-700 active:scale-[0.97]'
            >
              <Trash size={14} />
              {t('Delete file')}
            </button>
          )}
          {file.state === 'active' && file.effective_from && (
            <span className='rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700'>{t('In force from {{date}}', { date: formatDay(file.effective_from) })}</span>
          )}
        </div>

        {file.review === 'pending' && (
          <div className='flex flex-wrap items-center gap-2.5 rounded-2xl border border-violet-200 bg-violet-50 p-3 text-[13px] text-violet-900'>
            <Translate size={18} weight='duotone' className='shrink-0 text-violet-600' />
            <span className='min-w-0 flex-1'>
              {t('Machine translation of {{path}}. Members see it after a reviewer confirms it reads right.', { path: file.translation_of ?? '' })}
            </span>
            {writer && (
              <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { reviewed: true }), t('Confirmed'))}>
                <SealCheck size={14} weight='bold' />
                {t('Confirm the translation')}
              </Button>
            )}
          </div>
        )}
        {file.review === 'reviewed' && (
          <p className='-mt-3 inline-flex items-center gap-1.5 justify-self-start rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700'>
            <SealCheck size={13} weight='fill' />
            {t('Translation reviewed by {{name}}', { name: file.reviewed_by ?? '' })}
          </p>
        )}

        {(props.space.can_manage || (file.audience?.length ?? 0) > 0) && (
          <Section icon={<LockSimple size={13} />} title={t('Who can see it')}>
            <div className='flex flex-wrap gap-1.5'>
              <button
                type='button'
                disabled={!props.space.can_manage || busy}
                onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { audience: [] }))}
                className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${!file.audience?.length ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-600 enabled:hover:bg-ink/[0.08]'}`}
              >
                <UsersThree size={13} />
                {t('Everyone in the Space')}
              </button>
              {roles.map((role) => {
                const on = file.audience?.includes(role.id) ?? false
                return (
                  <button
                    key={role.id}
                    type='button'
                    aria-pressed={on}
                    disabled={!props.space.can_manage || busy}
                    onClick={() => {
                      const next = on ? (file.audience ?? []).filter((id) => id !== role.id) : [...(file.audience ?? []), role.id]
                      void run(() => spaceApi.updateFile(props.space.id, file.id, { audience: next }))
                    }}
                    className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${on ? 'bg-violet-600 text-white' : 'bg-ink/[0.05] text-neutral-600 enabled:hover:bg-ink/[0.08]'}`}
                  >
                    {on && <LockSimple size={12} weight='bold' />}
                    {role.label}
                  </button>
                )
              })}
            </div>
            <p className='text-[12px] text-neutral-500'>{t('Others, and Ebox in their conversations, do not see this file in lists, search, or answers. Managers always do.')}</p>
          </Section>
        )}

        {file.state === 'superseded' && (
          <div className='flex items-start gap-2.5 rounded-2xl bg-amber-50 p-3 text-[13px] text-amber-800'>
            <ArrowRight size={16} className='mt-0.5 shrink-0' />
            <span className='min-w-0 flex-1'>{t('Replaced by {{path}}. Ebox reads it only when asked about the past.', { path: file.superseded_by ?? '' })}</span>
          </div>
        )}

        {(facts?.issues?.length ?? 0) > 0 && (
          <div className='rounded-2xl bg-rose-50 p-3.5'>
            <p className='flex items-center gap-1.5 text-[13px] font-semibold text-rose-700'>
              <WarningCircle size={16} weight='fill' />
              {t('Ebox found {{count}} things to check', { count: facts!.issues!.length })}
            </p>
            <ul className='mt-2 grid gap-1.5'>
              {facts!.issues!.map((issue, index) => (
                <li key={index} className='flex gap-2 text-[13px] leading-relaxed text-rose-900'>
                  <span className='mt-[7px] size-1.5 shrink-0 rounded-full bg-rose-400' />
                  <span className='min-w-0'>
                    <TranslatedText text={issue} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {file.summary ? (
          <div>
            <Translatable text={file.summary}>{(shown) => <p className='text-[14px] leading-relaxed text-neutral-800'>{shown}</p>}</Translatable>
          </div>
        ) : (
          file.status === 'ready' && (
            <div className='grid gap-2'>
              <span className='flex items-center gap-1.5 text-[12px] text-violet-600'>
                <span className='box-live size-1.5 rounded-full bg-violet-500' />
                {t('Ebox is reading it…')}
              </span>
              <span className='skeleton h-3 w-full rounded-full' />
              <span className='skeleton h-3 w-4/5 rounded-full' />
            </div>
          )
        )}

        {(facts?.amount || (facts?.parties?.length ?? 0) > 0) && (
          <div className='grid grid-cols-2 gap-2'>
            {facts?.amount && (
              <div className='rounded-2xl bg-neutral-50 p-3'>
                <p className='flex items-center gap-1 text-[11px] font-medium text-neutral-500'>
                  <Coins size={12} weight='bold' />
                  {t('Amount')}
                </p>
                <p className='mt-1 text-[16px] font-semibold tracking-[-0.01em] text-neutral-950 tabular-nums'>{facts.amount}</p>
              </div>
            )}
            {(facts?.parties?.length ?? 0) > 0 && (
              <div className={`rounded-2xl bg-neutral-50 p-3 ${facts?.amount ? '' : 'col-span-2'}`}>
                <p className='flex items-center gap-1 text-[11px] font-medium text-neutral-500'>
                  <Buildings size={12} weight='bold' />
                  {t('Parties')}
                </p>
                <ul className='mt-1 grid gap-0.5'>
                  {facts!.parties!.map((party) => (
                    <li key={party} className='truncate text-[13px] font-medium text-neutral-900' title={party}>
                      {party}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {facts && facts.key_facts.length > 0 && (
          <Section icon={<ListChecks size={14} weight='bold' />} title={t('Key facts')}>
            <ul className='grid gap-1.5'>
              {facts.key_facts.map((fact, index) => (
                <li key={index} className='flex gap-2.5 rounded-xl px-1 text-[13px] leading-relaxed text-neutral-700'>
                  <span className='mt-[7px] size-1.5 shrink-0 rounded-full bg-neutral-300' />
                  <span className='min-w-0'>
                    <TranslatedText text={fact} />
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {dates.length > 0 && (
          <Section icon={<CalendarPlus size={14} weight='bold' />} title={t('Dates in this file')}>
            <ol className='relative grid gap-0'>
              {dates.map((item, index) => {
                const past = daysUntil(item.date) < 0
                const key = `${item.date}${item.what}`
                const isNext = index === nextIndex
                return (
                  <li key={key} className='relative flex gap-3 pb-4 last:pb-0'>
                    {index < dates.length - 1 && <span className='absolute top-4 bottom-0 left-[7px] w-px bg-ink/[0.08]' aria-hidden />}
                    <span
                      className={`relative mt-1 size-[15px] shrink-0 rounded-full border-2 ${past ? 'border-neutral-300 bg-surface' : isNext ? 'border-[#0a7cff] bg-[#0a7cff] shadow-[0_0_0_4px_rgba(10,124,255,0.15)]' : 'border-[#0a7cff] bg-surface'}`}
                    />
                    <div className={`min-w-0 flex-1 ${past ? 'opacity-55' : ''}`}>
                      <p className='flex flex-wrap items-center gap-2'>
                        <span className='text-[13px] font-semibold text-neutral-900 tabular-nums'>{formatDay(item.date)}</span>
                        <Countdown day={item.date} />
                      </p>
                      <p className='mt-0.5 text-[13px] text-neutral-600'>
                        <TranslatedText text={item.what} />
                      </p>
                    </div>
                    {writer && !past && (
                      <button
                        type='button'
                        aria-label={tracked.includes(key) ? t('In the Box') : t('Track in Box')}
                        title={tracked.includes(key) ? t('In the Box') : t('Track in Box')}
                        disabled={busy || tracked.includes(key)}
                        onClick={() =>
                          void run(() => spaceApi.fileTask(props.space.id, file.id, `${item.what} · ${leaf(file.path)}`, item.date, props.model), t('Added to the Box')).then(
                            (ok) => ok && setTracked((list) => [...list, key])
                          )
                        }
                        className={`flex size-8 shrink-0 items-center justify-center self-start rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.92] ${tracked.includes(key) ? 'bg-emerald-50 text-emerald-600' : 'text-neutral-400 hover:bg-sky-50 hover:text-sky-700'}`}
                      >
                        {tracked.includes(key) ? <Check size={15} weight='bold' /> : <CalendarPlus size={16} />}
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          </Section>
        )}

        {versions.length > 0 && (
          <Section title={t('Versions')}>
            <ol className='grid gap-0'>
              {versions.map((version, index) => (
                <li key={version.id} className='relative flex gap-3 pb-4 last:pb-0'>
                  {index < versions.length - 1 && <span className='absolute top-7 bottom-0 left-[11px] w-px bg-ink/[0.08]' aria-hidden />}
                  <Avatar id={version.uploaded_by} name={version.uploader_name} ring={false} />
                  <div className='min-w-0 flex-1'>
                    <p className='flex flex-wrap items-center gap-x-2 text-[13px]'>
                      <a href={spaceFileUrl(props.space.id, version.id)} className='font-semibold text-neutral-900 hover:underline'>
                        v{version.version}
                      </a>
                      {version.id === file.id && <span className='rounded-full bg-sky-50 px-1.5 text-[11px] font-medium text-sky-700'>{t('This one')}</span>}
                      <span className='text-neutral-500'>
                        {version.uploader_name} · {formatTime(version.created_at)}
                      </span>
                    </p>
                    {version.changes && (
                      <ul className='mt-1.5 grid gap-1 rounded-xl bg-emerald-50/60 p-2'>
                        {version.changes.split('\n').map((line, at) => (
                          <li key={at} className='flex gap-1.5 text-[12px] leading-relaxed text-emerald-900'>
                            <span className='shrink-0 font-mono font-semibold text-emerald-600'>+</span>
                            <span className='min-w-0'>
                              <TranslatedText text={line} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        )}

        {writer && (
          <Section title={t('In force')}>
            <div className='grid gap-3 rounded-2xl border border-ink/[0.06] p-3'>
              <div className='flex flex-wrap items-center justify-between gap-2 text-[13px] text-neutral-700'>
                {t('In force from')}
                <DateField
                  label={t('In force from')}
                  value={file.effective_from ?? ''}
                  disabled={busy}
                  className='w-44'
                  onChange={(value) => void run(() => spaceApi.updateFile(props.space.id, file.id, { effective_from: value || null }))}
                />
              </div>
              {file.state === 'superseded' ? (
                <Button size='sm' disabled={busy} className='justify-self-start' onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { superseded_by: null }))}>
                  {t('Put back in force')}
                </Button>
              ) : (
                others.length > 0 && (
                  <div className='flex flex-wrap items-center gap-2'>
                    <Picker
                      label={t('Replaced by…')}
                      placeholder={t('Replaced by…')}
                      className='min-w-0 flex-1'
                      value={replacement || null}
                      onChange={(value) => setReplacement(value ?? '')}
                      options={others.map((other) => ({ value: other.path, label: leaf(other.path), hint: other.path }))}
                    />
                    <Button size='sm' disabled={busy || !replacement} onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { superseded_by: replacement }))}>
                      {t('Mark replaced')}
                    </Button>
                  </div>
                )
              )}
            </div>
          </Section>
        )}
      </div>
    </Sheet>
  )
}
