import { CheckCircle, ArrowRight, Buildings, CircleNotch, FolderSimple, LockSimple, PaperPlaneTilt, SealCheck, Sparkle, Translate, UploadSimple, UsersThree, CalendarPlus, Coins, DownloadSimple, ListChecks, Trash } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api, fileUrlTo, spaceApi, spaceFileUrl, teamRolesApi } from '../api'
import type { SpaceDetail, SpaceFile, TeamRole } from '../api'
import { formatDay, formatTime } from '../format'
import { isRulebook } from '../api-rules'
import { openFile } from '../open-file'
import { Avatar } from './avatar'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { FileEvidencePanel } from './file-evidence'
import { ProblemNote } from './problem'
import { DateField, Picker } from './controls'
import { Countdown, daysUntil, fileType, folderOf, folderWords, KINDS, leaf, size, TypeTile } from './file-kinds'
import { FilePreview, usePreview } from './file-preview'
import { RuleBeside } from './rules'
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

const ACTION = 't-press inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-ink/[0.1] px-3 text-[13px] font-medium text-neutral-800 hover:bg-ink/[0.03] disabled:opacity-50'
const NEW_FOLDER = '\u0000new'

/** Says what to change in the file; Ebox prepares it in a conversation on the desk, and nothing is saved until a person confirms. */
function AskChange(props: { /** The desk to ask on; none for a company rule, which is changed from a private conversation. */ space?: string; path: string; model: string; onStarted: (thread: string) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    try {
      const thread = props.space
        ? await spaceApi.startTask(props.space, t('Change the file “{{path}}”: {{what}}', { path: props.path, what: text.trim() }), [], props.model)
        : await api.createThread(t('Change the company rule “{{path}}”: {{what}}', { path: props.path, what: text.trim() }), [], props.model)
      props.onStarted(thread.id)
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <div className='box-reveal grid gap-2 rounded-2xl bg-ink/[0.03] p-3'>
      <textarea
        autoFocus
        rows={2}
        value={text}
        disabled={busy}
        aria-label={t('What should change?')}
        placeholder={t('What should change? For example: raise the meal allowance to 1,000,000')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void send()
        }}
        className='field-sizing-content w-full resize-none rounded-xl border border-ink/[0.08] bg-surface px-3 py-2 text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-[#0a7cff]'
      />
      <div className='flex items-center gap-3'>
        <p className='min-w-0 flex-1 text-[12px] text-neutral-500'>{t('You see each change before it is saved.')}</p>
        <Button size='sm' variant='primary' disabled={busy || !text.trim() || !props.model} onClick={() => void send()}>
          {busy ? <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' /> : <PaperPlaneTilt size={14} weight='fill' className='mr-1.5' />}
          {t('Tell Ebox')}
        </Button>
      </div>
    </div>
  )
}

/** Another name or folder for the file. Its type stays. */
function MoveFile(props: { file: SpaceFile; files: SpaceFile[]; busy: boolean; onSave: (to: { name: string; folder: string }) => void }) {
  const { t, i18n } = useTranslation()
  const own = leaf(props.file.path)
  const type = /\.[a-z0-9]{1,8}$/i.exec(own)?.[0] ?? ''
  const [name, setName] = useState(own.slice(0, own.length - type.length))
  const [folder, setFolder] = useState(folderOf(props.file.path))
  const [fresh, setFresh] = useState('')
  const folders = [...new Set([folderOf(props.file.path), ...props.files.map((file) => folderOf(file.path))])].filter(Boolean).sort()
  const target = folder === NEW_FOLDER ? fresh.trim() : folder
  return (
    <form
      className='box-reveal grid gap-2 rounded-2xl bg-ink/[0.03] p-3'
      onSubmit={(event) => {
        event.preventDefault()
        props.onSave({ name, folder: target })
      }}
    >
      <label className='flex h-10 items-center gap-1 rounded-xl border border-ink/[0.08] bg-surface px-3 text-[14px] focus-within:border-[#0a7cff]'>
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} aria-label={t('Name')} className='min-w-0 flex-1 bg-transparent text-neutral-900 outline-none' />
        <span className='text-neutral-400'>{type}</span>
      </label>
      <div className='flex flex-wrap items-center gap-2'>
        <Picker
          label={t('Folder')}
          className='min-w-44 flex-1'
          value={folder}
          onChange={(value) => setFolder(value ?? '')}
          options={[{ value: '', label: t('No folder') }, ...folders.map((path) => ({ value: path, label: folderWords(path, t, i18n.language) })), { value: NEW_FOLDER, label: t('New folder') }]}
        />
        {folder === NEW_FOLDER && (
          <input autoFocus value={fresh} onChange={(event) => setFresh(event.target.value)} placeholder={t('Folder name')} aria-label={t('Folder name')} className='h-9 min-w-0 flex-1 rounded-full border border-ink/[0.08] bg-surface px-3.5 text-[13px] text-neutral-900 outline-none focus:border-[#0a7cff]' />
        )}
        <Button size='sm' variant='primary' type='submit' disabled={props.busy || !name.trim() || (folder === NEW_FOLDER && !fresh.trim())}>
          {t('Save')}
        </Button>
      </div>
    </form>
  )
}

/**
 * A file on a desk, opened: the file itself, and beside it what can be done with it, what Ebox read in it,
 * its dates, and its versions.
 */
export function FileSheet(props: {
  space: SpaceDetail
  file: SpaceFile
  files: SpaceFile[]
  model: string
  onClose: () => void
  /** After a change; `next` is the version to show from now on. */
  onChanged: (next?: string) => void
  onOpenThread: (id: string) => void
  /** Its uploader and the desk's managers rename, move, and delete it. */
  owner: boolean
  /** For the team's admins: goes to the company rules page. */
  onRules?: () => void
  /** The version in force, when this is an earlier one. */
  latest?: SpaceFile
}) {
  const { t, i18n } = useTranslation()
  const { file } = props
  const facts = file.facts
  const [versions, setVersions] = useState<SpaceFile[]>([])
  const [busy, setBusy] = useState(false)
  const [tracked, setTracked] = useState<string[]>([])
  const [replacement, setReplacement] = useState('')
  const [form, setForm] = useState<'ask' | 'move' | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const url = spaceFileUrl(props.space.id, file.id)
  const preview = usePreview(file.id, () => spaceApi.preview(props.space.id, file.id))
  const writer = props.space.role !== 'viewer'
  const [roles, setRoles] = useState<TeamRole[]>([])
  useEffect(() => {
    if (props.space.can_manage) teamRolesApi.get(i18n.language.slice(0, 2)).then((data) => setRoles([...data.roles, ...data.presets.filter((preset) => file.audience?.includes(preset.id) && !data.roles.some((role) => role.id === preset.id))]), () => setRoles([]))
  }, [props.space.can_manage, i18n.language, file.audience])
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
  const rulebook = isRulebook(props.space)
  const kind = KINDS[facts?.kind ?? 'other']
  const name = leaf(file.path)
  const folder = folderOf(file.path)
  const newVersion = async (chosen: File | undefined) => {
    if (!chosen) return
    const type = (path: string) => /\.[a-z0-9]+$/i.exec(path)?.[0].toLowerCase()
    if (type(chosen.name) !== type(name)) return void toast.error(t('Choose a {{type}} file, like the one it replaces.', { type: type(name) ?? '' }))
    // The path is what makes it the next version, whatever the new file was called.
    let next: string | undefined
    if (await run(async () => (next = (await spaceApi.upload(props.space.id, new File([chosen], name, { type: chosen.type }), folder)).id), t('Saved as version {{version}}', { version: file.version + 1 }))) props.onChanged(next)
  }
  const remove = async () => {
    if (!window.confirm(t('Delete {{name}} and all its versions?', { name }))) return
    if (await run(() => spaceApi.removeFile(props.space.id, file.id), t('Deleted'))) props.onClose()
  }

  return (
    <Sheet label={name} onClose={props.onClose} full>
      {/* On a phone: what it is, the file, then its details. On a desk the file stays on the left. */}
      <div className='grid grid-cols-[minmax(0,1fr)] gap-6 px-5 pb-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr]'>
        <div className='grid grid-cols-[minmax(0,1fr)] content-start gap-6 lg:col-start-2'>
        <header className='flex items-start gap-3 pr-8'>
          <TypeTile name={name} picture={fileType(name) === 'image' ? url : undefined} size='lg' />
          <div className='min-w-0 flex-1'>
            <h2 className='text-[16px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950 [overflow-wrap:anywhere]'>{name}</h2>
            <p className='mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-neutral-500'>
              {t(kind.label)}
              <span className='text-neutral-300'>·</span>v{file.version}
              <span className='text-neutral-300'>·</span>
              {size(file.size)}
            </p>
            <p className='mt-0.5 truncate text-[12px] text-neutral-500'>
              <TranslatedText text={props.space.name} />
              {folder && ` › ${folderWords(folder, t, i18n.language)}`}
            </p>
          </div>
        </header>

        {props.latest ? (
          <div className='-mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 p-3 text-[13px] text-amber-800'>
            <span className='min-w-0 flex-1'>{t('This is an earlier version.')}</span>
            <a href={fileUrlTo('download', url)} className='font-medium hover:underline'>{t('Download')}</a>
            <Button size='sm' onClick={() => openFile({ space: props.space.id, file: props.latest!.id })}>
              {t('Open version {{version}}', { version: props.latest.version })}
            </Button>
          </div>
        ) : (
          <div className='-mt-3 grid gap-2'>
            {file.kept_at && (
              <p className='flex items-center gap-1.5 text-[12px] text-emerald-700'>
                <span className='inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-medium'>
                  <SealCheck size={12} weight='fill' />
                  {t('Approved · kept for good')}
                </span>
                <span className='min-w-0 text-neutral-500'>{t('To correct it, upload a new version.')}</span>
              </p>
            )}
            <div className='flex flex-wrap items-center gap-2'>
              {(writer || rulebook) && preview && preview !== 'failed' && preview.can_edit && (
                <Button size='sm' variant='primary' aria-expanded={form === 'ask'} className='min-h-9' onClick={() => setForm(form === 'ask' ? null : 'ask')}>
                  <Sparkle size={14} weight='fill' className='mr-1.5' />
                  {t('Have Ebox change it')}
                </Button>
              )}
              <a href={fileUrlTo('download', url)} className={ACTION}>
                <DownloadSimple size={14} />
                {t('Download')}
              </a>
              {writer && (
                <>
                  <input ref={upload} type='file' hidden accept={/\.[a-z0-9]+$/i.exec(name)?.[0]} onChange={(event) => void newVersion(event.target.files?.[0]).then(() => (event.target.value = ''))} />
                  <button type='button' disabled={busy} onClick={() => upload.current?.click()} className={ACTION}>
                    {busy ? <CircleNotch size={14} className='t-spinner animate-spin' /> : <UploadSimple size={14} />}
                    {t('New version')}
                  </button>
                </>
              )}
              {props.owner && !file.kept_at && (
                <>
                  <button type='button' aria-expanded={form === 'move'} onClick={() => setForm(form === 'move' ? null : 'move')} className={ACTION}>
                    <FolderSimple size={14} />
                    {t('Rename or move')}
                  </button>
                  <button type='button' disabled={busy} onClick={() => void remove()} className='t-press inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-neutral-500 hover:bg-rose-50 hover:text-rose-700'>
                    <Trash size={14} />
                    {t('Delete')}
                  </button>
                </>
              )}
            </div>
            {form === 'ask' && (
              <AskChange
                space={rulebook ? undefined : props.space.id}
                path={file.path}
                model={props.model}
                onStarted={(thread) => {
                  props.onClose()
                  props.onOpenThread(thread)
                }}
              />
            )}
            {form === 'move' && <MoveFile file={file} files={props.files} busy={busy} onSave={(to) => void run(() => spaceApi.updateFile(props.space.id, file.id, to), t('Saved')).then((ok) => ok && setForm(null))} />}
          </div>
        )}
        {file.state === 'active' && file.effective_from && (
          <span className='-mt-3 justify-self-start rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700'>{t('In force from {{date}}', { date: formatDay(file.effective_from) })}</span>
        )}

        </div>
        <div className='lg:sticky lg:top-0 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-start'>
          <FilePreview key={file.id} name={name} url={url} preview={preview} />
        </div>
        <div className='grid grid-cols-[minmax(0,1fr)] content-start gap-6 lg:col-start-2'>
        {props.onRules && !props.latest && (
          <RuleBeside
            fileId={file.id}
            path={file.path}
            rulebook={rulebook}
            title={(children) => (
              <Section icon={<UsersThree size={14} />} title={t('Who follows it')}>
                {children}
              </Section>
            )}
            onRules={() => {
              props.onClose()
              props.onRules!()
            }}
          />
        )}
        {file.review === 'pending' && (
          <div className='flex flex-wrap items-center gap-2.5 rounded-2xl border border-violet-200 bg-violet-50 p-3 text-[13px] text-violet-900'>
            <Translate size={16} weight='duotone' className='shrink-0 text-violet-600' />
            <span className='min-w-0 flex-1'>
              {t('Machine translation of {{path}}. Members see it after a reviewer confirms it reads right.', { path: file.translation_of ?? '' })}
            </span>
            {writer && (
              <Button size='sm' variant='primary' disabled={busy} onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { reviewed: true }), t('Confirmed'))}>
                <SealCheck size={14} />
                {t('Confirm the translation')}
              </Button>
            )}
          </div>
        )}
        {file.review === 'reviewed' && (
          <p className='-mt-3 inline-flex items-center gap-1.5 justify-self-start rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700'>
            <SealCheck size={14} weight='fill' />
            {t('Translation reviewed by {{name}}', { name: file.reviewed_by ?? '' })}
          </p>
        )}

        {file.state === 'superseded' && (
          <div className='flex items-start gap-2.5 rounded-2xl bg-amber-50 p-3 text-[13px] text-amber-800'>
            <ArrowRight size={16} className='mt-0.5 shrink-0' />
            <span className='min-w-0 flex-1'>{t('Replaced by {{path}}. Ebox reads it only when asked about the past.', { path: file.superseded_by ?? '' })}</span>
          </div>
        )}

        <FileEvidencePanel key={file.id} spaceId={props.space.id} file={file} />

        {file.summary ? (
          <div>
            {facts?.headline && (
              <h3 className='mb-1.5 text-[15px] leading-snug font-semibold text-neutral-950'>
                <TranslatedText text={facts.headline} />
              </h3>
            )}
            <Translatable text={file.summary}>{(shown) => <p className='text-[14px] leading-relaxed text-neutral-800'>{shown}</p>}</Translatable>
          </div>
        ) : file.summary_state === 'reading' ? (
          <div className='grid gap-2'>
            <span className='flex items-center gap-1.5 text-[12px] text-violet-600'>
              <span className='box-live size-1.5 rounded-full bg-violet-500' />
              {t('Ebox is reading it…')}
            </span>
            <span className='skeleton h-3 w-full rounded-full' />
            <span className='skeleton h-3 w-4/5 rounded-full' />
          </div>
        ) : (
          file.summary_state === 'unread' && (
            <ProblemNote
              what={t('Ebox has not read this yet')}
              problem={file.summary_problem}
              retry={t('Read it now')}
              busy={busy}
              onRetry={writer ? () => void run(() => spaceApi.readFile(props.space.id, file.id)) : undefined}
            />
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
          <Section icon={<ListChecks size={14} />} title={t('Key facts')}>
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
          <Section icon={<CalendarPlus size={14} />} title={t('Dates in this file')}>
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
                    {writer && !past && !rulebook && (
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
                        className={`flex size-8 shrink-0 items-center justify-center self-start rounded-full t-press t-press--icon ${tracked.includes(key) ? 'bg-emerald-50 text-emerald-600' : 'text-neutral-400 hover:bg-sky-50 hover:text-sky-700'}`}
                      >
                        {tracked.includes(key) ? <CheckCircle size={16} weight='fill' /> : <CalendarPlus size={16} />}
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          </Section>
        )}

        {(props.space.can_manage || (file.audience?.length ?? 0) > 0) && (
          <Section icon={<LockSimple size={14} />} title={t('Who can see it')}>
            <div className='flex flex-wrap gap-1.5'>
              <button
                type='button'
                disabled={!props.space.can_manage || busy}
                onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { audience: [] }))}
                className={`t-press flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium ${!file.audience?.length ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.05] text-neutral-600 enabled:hover:bg-ink/[0.08]'}`}
              >
                <UsersThree size={14} />
                {rulebook ? t('Everyone it applies to') : t('Everyone in the Space')}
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
                    className={`t-press flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium ${on ? 'bg-violet-600 text-white' : 'bg-ink/[0.05] text-neutral-600 enabled:hover:bg-ink/[0.08]'}`}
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

        {versions.length > 0 && (
          <Section title={t('Versions')}>
            <ol className='grid gap-0'>
              {versions.map((version, index) => (
                <li key={version.id} className='relative flex gap-3 pb-4 last:pb-0'>
                  {index < versions.length - 1 && <span className='absolute top-7 bottom-0 left-[11px] w-px bg-ink/[0.08]' aria-hidden />}
                  <Avatar id={version.uploaded_by} name={version.uploader_name} ring={false} />
                  <div className='min-w-0 flex-1'>
                    <p className='flex flex-wrap items-center gap-x-2 text-[13px]'>
                      <button type='button' disabled={version.id === file.id} onClick={() => openFile({ space: props.space.id, file: version.id })} className='font-semibold text-neutral-900 enabled:hover:underline'>
                        v{version.version}
                      </button>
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

        {writer && !props.latest && !file.kept_at && (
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
      </div>
    </Sheet>
  )
}
