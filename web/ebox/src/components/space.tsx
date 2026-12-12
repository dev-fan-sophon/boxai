import { CircleNotch, File as FileIcon, Folder, MagnifyingGlass, Question, Trash, UploadSimple, WarningCircle, X } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, spaceApi, spaceFileUrl, workspaceApi } from '../api'
import type { SpacePerson, SpaceRole } from '../api'
import type { Me, SpaceDetail, SpaceFile, SpaceInput, SpaceSearchHit, SpaceTemplate, SpaceVisibility, TaskCard, WorkspaceMember } from '../api'
import { SPACE_CHANGED } from './box'
import { Button } from './button'
import { Composer } from './composer'
import { formatDate, formatDay, formatTime } from '../format'
import i18n from '../i18n'
import { useTranslatedMap } from '../translation'
import { Translatable, TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

const field =
  'h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function Card(props: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className='rounded-2xl border border-black/[0.07] bg-white/80 p-4 md:p-5'>
      <div className='flex items-start gap-3'>
        <div className='min-w-0 flex-1'>
          <h2 className='text-[15px] font-semibold text-neutral-900'>{props.title}</h2>
          {props.description && <p className='mt-1 text-[13px] text-neutral-500'>{props.description}</p>}
        </div>
        {props.action}
      </div>
      <div className='mt-3'>{props.children}</div>
    </section>
  )
}

/** The Space's name, goal, and who can see it; used to create one and to edit it. */
export function SpaceForm(props: { me: Me; initial?: SpaceDetail; onSaved: (id: string) => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language.startsWith('vi') ? 'vi' : 'en'
  const [name, setName] = useState(props.initial?.name ?? '')
  const [goal, setGoal] = useState(props.initial?.goal ?? '')
  const [templates, setTemplates] = useState<SpaceTemplate[]>([])
  const [template, setTemplate] = useState<SpaceTemplate | null>(null)
  const [visibility, setVisibility] = useState<SpaceVisibility>(props.initial?.visibility ?? 'workspace')
  const [members, setMembers] = useState<number[]>(props.initial?.members ?? [props.me.id])
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [])
  useEffect(() => {
    if (!props.initial) spaceApi.templates(lang).then(setTemplates, () => setTemplates([]))
  }, [props.initial, lang])
  // Templates are written in Vietnamese and English; a reader of another language sees them translated.
  const foreign = lang === 'en' && !i18n.language.startsWith('en')
  const tr = useTranslatedMap(foreign ? templates.flatMap((item) => [item.name, item.summary, item.flow, item.goal]) : [])
  const shown = (text: string) => (foreign ? tr(text) : text)
  // A template fills in the name and goal, unless the person already changed them.
  const choose = (next: SpaceTemplate | null) => {
    if (!name.trim() || name === (template ? shown(template.name) : '')) setName(next ? shown(next.name) : '')
    if (!goal.trim() || goal === (template ? shown(template.goal) : '')) setGoal(next ? shown(next.goal) : '')
    setTemplate(next)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const input: SpaceInput = { name, goal, visibility, members, ...(template ? { template: template.id, lang } : {}) }
    try {
      const saved = props.initial ? await spaceApi.update(props.initial.id, input) : await spaceApi.create(input)
      props.onSaved(saved.id)
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card
      title={props.initial ? t('Edit space') : t('New space')}
      description={t('A space is where your team works toward one goal. Tasks and files in it belong to the team.')}
    >
      <form className='grid gap-3' onSubmit={(event) => void submit(event)}>
        {templates.length > 0 && (
          <fieldset className='grid gap-1.5'>
            <legend className='mb-1.5 text-[13px] text-neutral-600'>{t('Start from')}</legend>
            <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
              {[null, ...templates].map((item) => {
                const selected = (template?.id ?? null) === (item?.id ?? null)
                return (
                  <button
                    key={item?.id ?? 'blank'}
                    type='button'
                    aria-pressed={selected}
                    onClick={() => choose(item)}
                    className={`rounded-xl border px-3 py-2.5 text-left ${selected ? 'border-[#0a7cff] bg-[#0a7cff]/[0.05]' : 'border-black/[0.08] bg-white hover:bg-black/[0.02]'}`}
                  >
                    <span className='block text-[14px] font-medium text-neutral-900'>{item ? shown(item.name) : t('Blank space')}</span>
                    <span className='mt-0.5 block text-[12px] text-neutral-500'>
                      {item ? shown(item.summary) : t('Your own goal, with the default Box. Ask Ebox later to shape it.')}
                    </span>
                    {item && <span className='mt-1 block truncate text-[11px] text-neutral-400'>{shown(item.flow)}</span>}
                  </button>
                )
              })}
            </div>
          </fieldset>
        )}
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Name')}
          <input className={field} value={name} maxLength={80} required placeholder={t('e.g. Q1 social insurance')} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {template ? t('Goal and how to work') : t('Goal')}
          <textarea
            className='field-sizing-content max-h-80 min-h-20 w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'
            value={goal}
            maxLength={2000}
            placeholder={t('What the team wants done. Ebox keeps it in mind in every task here.')}
            onChange={(event) => setGoal(event.target.value)}
          />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Who can see it')}
          <select className={field} value={visibility} onChange={(event) => setVisibility(event.target.value as SpaceVisibility)}>
            <option value='workspace'>{t('Everyone in the team')}</option>
            <option value='members'>{t('Only chosen members')}</option>
          </select>
        </label>
        {visibility === 'members' && (
          <fieldset className='grid gap-1.5 rounded-xl bg-neutral-50 p-3'>
            <legend className='sr-only'>{t('Members')}</legend>
            {team.map((member) => (
              <label key={member.user_id} className='flex items-center gap-2 text-[14px] text-neutral-800'>
                <input
                  type='checkbox'
                  checked={members.includes(member.user_id) || member.user_id === props.me.id}
                  disabled={member.user_id === props.me.id}
                  onChange={(event) =>
                    setMembers((list) =>
                      event.target.checked ? [...list, member.user_id] : list.filter((id) => id !== member.user_id)
                    )
                  }
                />
                {member.display_name || member.username}
              </label>
            ))}
            <p className='text-[12px] text-neutral-500'>{t('Team admins can always see every space.')}</p>
          </fieldset>
        )}
        <div className='flex gap-2'>
          <Button type='submit' variant='primary' disabled={busy}>
            {props.initial ? t('Save') : t('Create space')}
          </Button>
          <Button onClick={props.onCancel}>{t('Cancel')}</Button>
        </div>
      </form>
    </Card>
  )
}

function TaskRow(props: { task: TaskCard; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  const tr = useTranslatedMap(props.task.stage_label ? [props.task.stage_label] : [])
  const { task } = props
  return (
    <li>
      <button
        type='button'
        onClick={() => props.onOpen(task.id)}
        className='flex w-full items-start gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-black/[0.03]'
      >
        <span className='mt-0.5 shrink-0'>
          {task.waiting.length > 0 ? (
            <Question size={18} weight='fill' className='text-amber-500' aria-label={t('Needs an answer')} />
          ) : task.status === 'running' ? (
            <CircleNotch size={18} className='animate-spin text-[#0a7cff]' aria-label={t('Running')} />
          ) : task.status === 'error' ? (
            <WarningCircle size={18} weight='fill' className='text-rose-500' aria-label={t('Failed')} />
          ) : (
            <span className='mt-1 block size-2.5 rounded-full bg-neutral-300' aria-hidden />
          )}
        </span>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[14px] text-neutral-900'>
            {task.number !== null && <span className='mr-1.5 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>}
            <TranslatedText text={task.title} />
          </span>
          <span className='line-clamp-2 block text-[12px] text-neutral-500'>
            {task.waiting.length > 0
              ? t('Waiting: {{title}}', { title: task.waiting[0] })
              : [task.stage_label && (i18n.exists(task.stage_label) ? t(task.stage_label) : tr(task.stage_label)), task.assignee_name, task.due_date && t('Due {{date}}', { date: formatDay(task.due_date) }), task.people.join(', '), formatTime(task.updated_at)]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        </span>
      </button>
    </li>
  )
}

/** Folders that hold files, with their parents, in tree order. */
function folderTree(files: SpaceFile[]): string[] {
  const folders = new Set<string>()
  for (const file of files) {
    const parts = file.path.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join('/'))
  }
  return [...folders].sort()
}

const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** One document: its summary and key facts, dates to track, whether it is in force, and its versions. */
function FileDetail(props: { space: SpaceDetail; file: SpaceFile; files: SpaceFile[]; model: string; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation()
  const { file } = props
  const [versions, setVersions] = useState<SpaceFile[]>([])
  const [busy, setBusy] = useState(false)
  const [replacement, setReplacement] = useState('')
  const writer = props.space.role !== 'viewer'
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
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const others = props.files.filter((other) => other.path !== file.path && other.state === 'active')
  return (
    <div className='mt-3 grid gap-3 rounded-xl border border-black/[0.08] bg-neutral-50 p-3 text-[13px]'>
      <div className='flex items-start gap-2'>
        <div className='min-w-0 flex-1'>
          <p className='font-semibold break-all text-neutral-900'>{file.path}</p>
          <p className='text-[12px] text-neutral-500'>
            v{file.version} · {size(file.size)} · {file.uploader_name}
            {file.effective_from && ` · ${t('from {{date}}', { date: file.effective_from })}`}
          </p>
        </div>
        <a href={spaceFileUrl(props.space.id, file.id)} className='shrink-0 text-[13px] text-[#0a7cff]'>
          {t('Download')}
        </a>
        <button type='button' aria-label={t('Close')} className='shrink-0 rounded-full p-1 text-neutral-500 hover:bg-black/[0.05]' onClick={props.onClose}>
          <X size={14} />
        </button>
      </div>
      {file.state === 'superseded' && (
        <p className='rounded-lg bg-amber-50 px-2 py-1.5 text-amber-800'>
          {t('Replaced by {{path}}. Ebox reads it only when asked about the past.', { path: file.superseded_by ?? '' })}
        </p>
      )}
      {file.summary ? (
        <Translatable text={file.summary} className='-mt-2 justify-self-start'>
          {(shown) => <p className='text-neutral-800'>{shown}</p>}
        </Translatable>
      ) : (
        file.status === 'ready' && <p className='text-neutral-400'>{t('Summarizing…')}</p>
      )}
      {file.facts && file.facts.key_facts.length > 0 && (
        <ul className='list-disc pl-5 text-neutral-700'>
          {file.facts.key_facts.map((fact, index) => (
            <li key={index}>
              <TranslatedText text={fact} />
            </li>
          ))}
        </ul>
      )}
      {file.facts && file.facts.due_dates.length > 0 && (
        <div>
          <h4 className='text-[12px] font-semibold text-neutral-600'>{t('Dates in this file')}</h4>
          <ul className='mt-1 grid gap-1'>
            {file.facts.due_dates.map((item) => (
              <li key={`${item.date}${item.what}`} className='flex items-center gap-2'>
                <span className='shrink-0 text-neutral-500 tabular-nums'>{item.date}</span>
                <span className='min-w-0 flex-1 truncate text-neutral-800'>{item.what}</span>
                {writer && (
                  <Button
                    size='sm'
                    disabled={busy}
                    onClick={() =>
                      void run(() => spaceApi.fileTask(props.space.id, file.id, `${item.what} · ${leaf(file.path)}`, item.date, props.model), t('Added to the Box'))
                    }
                  >
                    {t('Track in Box')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {writer && (
        <div className='grid gap-2'>
          <label className='flex flex-wrap items-center gap-2 text-neutral-600'>
            {t('In force from')}
            <input
              type='date'
              className='rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
              value={file.effective_from ?? ''}
              disabled={busy}
              onChange={(event) => void run(() => spaceApi.updateFile(props.space.id, file.id, { effective_from: event.target.value || null }))}
            />
          </label>
          {file.state === 'superseded' ? (
            <div>
              <Button size='sm' disabled={busy} onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { superseded_by: null }))}>
                {t('Put back in force')}
              </Button>
            </div>
          ) : (
            others.length > 0 && (
              <div className='flex flex-wrap items-center gap-2'>
                <select
                  className='min-w-0 flex-1 rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
                  value={replacement}
                  onChange={(event) => setReplacement(event.target.value)}
                >
                  <option value=''>{t('Replaced by…')}</option>
                  {others.map((other) => (
                    <option key={other.id} value={other.path}>
                      {other.path}
                    </option>
                  ))}
                </select>
                <Button
                  size='sm'
                  disabled={busy || !replacement}
                  onClick={() => void run(() => spaceApi.updateFile(props.space.id, file.id, { superseded_by: replacement }))}
                >
                  {t('Mark replaced')}
                </Button>
              </div>
            )
          )}
        </div>
      )}
      <div>
        <h4 className='text-[12px] font-semibold text-neutral-600'>{t('Versions')}</h4>
        <ol className='mt-1 grid gap-2'>
          {versions.map((version) => (
            <li key={version.id} className='border-l-2 border-black/[0.08] pl-2'>
              <a href={spaceFileUrl(props.space.id, version.id)} className='font-medium text-neutral-900'>
                v{version.version}
              </a>
              <span className='text-[12px] text-neutral-500'>
                {' '}
                · {version.uploader_name} · {formatTime(version.created_at)}
              </span>
              {version.changes && (
                <ul className='list-disc pl-5 text-[12px] text-neutral-700'>
                  {version.changes.split('\n').map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

/** The Space's shared folder: browse by folder, see what each document says and whether it is in force, and its versions. */
function Files(props: { space: SpaceDetail; me: Me; model: string }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<SpaceFile[] | null>(null)
  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SpaceSearchHit[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const [showOld, setShowOld] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [questions, setQuestions] = useState<{ file: SpaceFile; old: SpaceFile }[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const writer = props.space.role !== 'viewer'
  const load = useCallback(() => {
    spaceApi.files(props.space.id).then(
      (next) =>
        setFiles((previous) => {
          // A new summary may have drafted deadline tasks: the Box reloads to show them.
          const summarized = new Set(previous?.filter((file) => file.summary).map((file) => file.id))
          if (previous && next.some((file) => file.summary && !summarized.has(file.id))) {
            setTimeout(() => window.dispatchEvent(new Event(SPACE_CHANGED)))
          }
          return next
        }),
      (error: unknown) => toast.error(t(message(error)))
    )
  }, [props.space.id, t])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // Documents are read and summarized in the background; refresh until they are.
  useEffect(() => {
    if (!files?.some((file) => file.status === 'processing' || (file.status === 'ready' && !file.summary && Date.now() - file.created_at < 20 * 60_000))) return
    const timer = setTimeout(load, 4000)
    return () => clearTimeout(timer)
  }, [files, load])

  const upload = async (list: FileList | null) => {
    if (!list) return
    const target = normalize(folder)
    for (const file of Array.from(list)) {
      setUploading((count) => count + 1)
      try {
        const added = await spaceApi.upload(props.space.id, file, target)
        if (added.version > 1) toast.success(t('{{name}} is now version {{version}}', { name: leaf(added.path), version: added.version }))
        if (added.candidates.length > 0) setQuestions((items) => [...items, ...added.candidates.map((old) => ({ file: added, old }))])
      } catch (error) {
        toast.error(t('Could not upload {{name}}', { name: file.name }), { description: t(message(error)) })
      } finally {
        setUploading((count) => count - 1)
      }
    }
    window.dispatchEvent(new Event(SPACE_CHANGED))
  }
  const answer = async (question: { file: SpaceFile; old: SpaceFile }, replaces: boolean) => {
    setQuestions((items) => items.filter((item) => item !== question))
    if (!replaces) return
    try {
      await spaceApi.updateFile(props.space.id, question.old.id, { superseded_by: question.file.path })
      window.dispatchEvent(new Event(SPACE_CHANGED))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const search = async (event: FormEvent) => {
    event.preventDefault()
    if (!query.trim()) {
      setHits(null)
      return
    }
    try {
      setHits(await spaceApi.search(props.space.id, query))
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const remove = async (file: SpaceFile) => {
    if (!window.confirm(t('Delete {{name}} and all its versions?', { name: file.path }))) return
    try {
      await spaceApi.removeFile(props.space.id, file.id)
      setOpenId(null)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  const current = normalize(folder)
  const folders = files ? folderTree(files) : []
  const replaced = files?.filter((file) => file.state === 'superseded').length ?? 0
  const shown = (files ?? []).filter(
    (file) => (showOld || file.state === 'active') && (!current || file.path.startsWith(`${current}/`))
  )
  const opened = files?.find((file) => file.id === openId)
  return (
    <Card title={t('Files')} description={t('Ebox reads every file here when it works on this space’s tasks. Up to 20 MB each.')}>
      {writer && (
        <div className='flex flex-wrap items-end gap-2'>
          <label className='grid flex-1 gap-1 text-[13px] text-neutral-600'>
            {t('Folder (optional)')}
            <input className={field} value={folder} placeholder={t('e.g. contracts/2026')} onChange={(event) => setFolder(event.target.value)} />
          </label>
          <input ref={picker} type='file' multiple className='hidden' onChange={(event) => void upload(event.target.files).then(() => (event.target.value = ''))} />
          <Button variant='primary' className='gap-1.5' disabled={uploading > 0} onClick={() => picker.current?.click()}>
            {uploading > 0 ? <CircleNotch size={16} className='animate-spin' /> : <UploadSimple size={16} />}
            {t('Upload')}
          </Button>
        </div>
      )}
      {writer && <p className='mt-1 text-[12px] text-neutral-500'>{t('Uploading a file with the same name in the same folder adds a new version.')}</p>}
      {questions.map((question) => (
        <div key={`${question.file.id}-${question.old.id}`} className='mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-[13px]'>
          <p className='font-medium break-all text-sky-900'>{t('Does {{new}} replace {{old}}?', { new: question.file.path, old: question.old.path })}</p>
          <p className='mt-1 text-[12px] text-sky-700'>{t('If it does, Ebox stops using the old one unless asked about the past.')}</p>
          <div className='mt-2 flex gap-2'>
            <Button size='sm' variant='primary' onClick={() => void answer(question, true)}>
              {t('Yes, it replaces it')}
            </Button>
            <Button size='sm' onClick={() => void answer(question, false)}>
              {t('No, both apply')}
            </Button>
          </div>
        </div>
      ))}
      <form className='mt-3 flex gap-2' onSubmit={(event) => void search(event)}>
        <input className={field} value={query} placeholder={t('Search inside the files')} onChange={(event) => setQuery(event.target.value)} />
        <Button type='submit' aria-label={t('Search')}>
          <MagnifyingGlass size={16} />
        </Button>
      </form>
      {hits && (
        <ul className='mt-3 divide-y divide-black/[0.06] rounded-xl bg-neutral-50 px-3 text-[13px]'>
          {hits.length === 0 && <li className='py-2 text-neutral-500'>{t('No file contains that.')}</li>}
          {hits.map((hit) => (
            <li key={`${hit.file_id}:${hit.line}`} className='py-2'>
              <a href={spaceFileUrl(props.space.id, hit.file_id)} className='block truncate font-medium text-neutral-900'>
                {hit.path}
                {hit.line > 0 && <span className='font-normal text-neutral-500'> · {t('line {{line}}', { line: hit.line })}</span>}
              </a>
              <p className='truncate text-neutral-600'>{hit.text}</p>
            </li>
          ))}
        </ul>
      )}
      {files === null ? (
        <p className='mt-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>
      ) : files.length === 0 ? (
        <p className='mt-3 text-[13px] text-neutral-500'>{t('No files yet.')}</p>
      ) : (
        <div className='mt-3 grid grid-cols-1 gap-3 @xl:grid-cols-[180px_minmax(0,1fr)]'>
          <nav aria-label={t('Folders')} className='flex min-w-0 gap-1 overflow-x-auto @xl:flex-col @xl:overflow-visible'>
            {['', ...folders].map((path) => {
              const depth = path ? path.split('/').length : 0
              return (
                <button
                  key={path || '/'}
                  type='button'
                  aria-current={current === path}
                  onClick={() => setFolder(path)}
                  style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-lg py-1 pr-2 text-left text-[13px] ${current === path ? 'bg-neutral-900 text-white' : 'text-neutral-700 hover:bg-black/[0.04]'}`}
                >
                  <Folder size={14} className='shrink-0' />
                  <span className='truncate'>{path ? leaf(path) : t('All files')}</span>
                </button>
              )
            })}
            {replaced > 0 && (
              <label className='mt-1 flex shrink-0 items-center gap-1.5 px-2 text-[12px] text-neutral-500'>
                <input type='checkbox' checked={showOld} onChange={(event) => setShowOld(event.target.checked)} />
                {t('Show replaced ({{count}})', { count: replaced })}
              </label>
            )}
          </nav>
          <div className='min-w-0'>
            {shown.length === 0 && <p className='text-[13px] text-neutral-500'>{t('No files here.')}</p>}
            <ul className='grid grid-cols-1 gap-2'>
              {shown.map((file) => {
                const old = file.state === 'superseded'
                return (
                  <li key={file.id} className={`rounded-xl border px-3 py-2 ${openId === file.id ? 'border-[#0a7cff]' : 'border-black/[0.07]'} ${old ? 'bg-neutral-50 opacity-60' : 'bg-white'}`}>
                    <div className='flex items-start gap-2'>
                      <button type='button' className='min-w-0 flex-1 text-left' onClick={() => setOpenId(openId === file.id ? null : file.id)}>
                        <span className='flex items-center gap-1.5'>
                          <FileIcon size={15} className='shrink-0 text-neutral-400' />
                          <span className={`min-w-0 truncate text-[14px] font-medium text-neutral-900 ${old ? 'line-through' : ''}`}>{leaf(file.path)}</span>
                          {file.version > 1 && <span className='shrink-0 rounded-md bg-black/[0.05] px-1.5 text-[11px] text-neutral-600'>v{file.version}</span>}
                          {old ? (
                            <span className='shrink-0 rounded-md bg-amber-100 px-1.5 text-[11px] text-amber-800'>{t('Replaced')}</span>
                          ) : (
                            file.effective_from && <span className='shrink-0 rounded-md bg-emerald-50 px-1.5 text-[11px] text-emerald-700'>{t('from {{date}}', { date: file.effective_from })}</span>
                          )}
                        </span>
                        <span className='block truncate text-[12px] text-neutral-500'>
                          {current ? '' : `${file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '/'} · `}
                          {size(file.size)} · {file.uploader_name} · {formatDate(file.created_at)}
                          {file.status === 'processing' && ` · ${t('Reading…')}`}
                          {file.status === 'failed' && ` · ${t('Could not read the text')}`}
                        </span>
                        {old && file.superseded_by && <span className='block truncate text-[12px] text-amber-700'>→ {file.superseded_by}</span>}
                        {file.summary && (
                          <span className='mt-0.5 line-clamp-2 block text-[13px] text-neutral-700'>
                            <TranslatedText text={file.summary} />
                          </span>
                        )}
                      </button>
                      {(file.uploaded_by === props.me.id || props.space.can_manage) && (
                        <button
                          type='button'
                          aria-label={t('Delete file')}
                          className='shrink-0 rounded-full p-1.5 text-neutral-500 hover:bg-black/[0.05] hover:text-rose-600'
                          onClick={() => void remove(file)}
                        >
                          <Trash size={16} />
                        </button>
                      )}
                    </div>
                    {opened?.id === file.id && (
                      <FileDetail space={props.space} file={opened} files={files} model={props.model} onClose={() => setOpenId(null)} onChanged={load} />
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </Card>
  )
}

/** A folder as the server stores it: no empty, leading, or trailing parts. */
const normalize = (path: string) =>
  path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/')

/** A Space: its goal, a composer to start a task, the tasks as live cards, its results, and its folder. */
/** The Space's people: their role here and their roles in the Box. Managers change them. */
function People(props: { space: SpaceDetail; boxRoles: { id: string; label: string }[] }) {
  const { t } = useTranslation()
  const [people, setPeople] = useState<SpacePerson[] | null>(null)
  const load = useCallback(() => {
    spaceApi.people(props.space.id).then(setPeople, () => setPeople([]))
  }, [props.space.id])
  useEffect(load, [load])
  const change = async (userId: number, update: { role?: SpaceRole | null; box_roles?: string[] }) => {
    try {
      await spaceApi.setPerson(props.space.id, userId, update)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  if (!people || people.length === 0) return null
  const manage = props.space.can_manage
  return (
    <Card
      title={t('People')}
      description={t('Managers change the space and its Box, members work in it, viewers only read. Roles from the team settings apply in every space.')}
    >
      <ul className='divide-y divide-black/[0.06]'>
        {people.map((person) => (
          <li key={person.user_id} className='flex flex-wrap items-center gap-2 py-2'>
            <span className='min-w-[8rem] flex-1 break-words text-[14px] text-neutral-900'>{person.name}</span>
            {manage && !person.creator ? (
              <select
                aria-label={t('Role')}
                className='rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[13px]'
                value={person.role}
                onChange={(event) => void change(person.user_id, { role: event.target.value as SpaceRole })}
              >
                <option value='manager'>{t('Manager')}</option>
                <option value='member'>{t('Member')}</option>
                <option value='viewer'>{t('Viewer')}</option>
              </select>
            ) : (
              <span className='text-[13px] text-neutral-500'>{t(person.role === 'manager' ? 'Manager' : person.role === 'viewer' ? 'Viewer' : 'Member')}</span>
            )}
            {props.boxRoles.map((role) => (
              <label
                key={role.id}
                className='flex items-center gap-1 text-[13px] text-neutral-700'
                title={person.team_roles.includes(role.id) ? t('Given in the team settings') : undefined}
              >
                <input
                  type='checkbox'
                  disabled={!manage || person.team_roles.includes(role.id)}
                  checked={person.box_roles.includes(role.id) || person.team_roles.includes(role.id)}
                  onChange={(event) =>
                    void change(person.user_id, {
                      box_roles: event.target.checked ? [...person.box_roles, role.id] : person.box_roles.filter((id) => id !== role.id),
                    })
                  }
                />
                {role.label}
              </label>
            ))}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** A Space with its tasks, results, and Box roles, reloaded whenever the Box or folder changes it. */
function useSpace(spaceId: string) {
  const { t } = useTranslation()
  const [space, setSpace] = useState<SpaceDetail | null>(null)
  const [results, setResults] = useState<Awaited<ReturnType<typeof spaceApi.artifacts>>>([])
  const [boxRoles, setBoxRoles] = useState<{ id: string; label: string }[]>([])
  const load = useCallback(() => {
    spaceApi.get(spaceId).then(setSpace, (error: unknown) => toast.error(t(message(error))))
    boxApi.get(spaceId).then((box) => setBoxRoles(box.definition.roles), () => setBoxRoles([]))
    spaceApi.artifacts(spaceId).then(setResults, () => setResults([]))
  }, [spaceId, t])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // Task cards follow their runs while anything is running.
  useEffect(() => {
    if (!space?.threads.some((task) => task.status === 'running')) return
    const timer = setTimeout(load, 5000)
    return () => clearTimeout(timer)
  }, [space, load])
  return { space, results, boxRoles, load }
}

export type SpaceSectionId = 'tasks' | 'results' | 'files' | 'people' | 'about'

/** One part of a Space shown in its Box: its tasks, results, folder, people, or goal. */
export function SpaceSection(props: {
  me: Me
  spaceId: string
  section: SpaceSectionId
  model: string
  onOpenThread: (id: string) => void
  onArchived: () => void
}) {
  const { t } = useTranslation()
  const { space, results, boxRoles, load } = useSpace(props.spaceId)
  const [editing, setEditing] = useState(false)
  const archive = async () => {
    if (!window.confirm(t('Archive this space? It is hidden from everyone until its creator or a team admin restores it on the team page.'))) return
    try {
      await spaceApi.archive(props.spaceId)
      props.onArchived()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  if (!space) return <p className='px-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  const body =
    props.section === 'tasks' ? (
      <Card title={t('Tasks')} description={t('Everyone who can see this space can open a task and write in it.')}>
        {space.threads.length === 0 ? (
          <p className='text-[13px] text-neutral-500'>{t('Nothing here.')}</p>
        ) : (
          <ul>
            {space.threads.map((task) => (
              <TaskRow key={task.id} task={task} onOpen={props.onOpenThread} />
            ))}
          </ul>
        )}
      </Card>
    ) : props.section === 'results' ? (
      <Card title={t('Results')}>
        {results.length === 0 ? (
          <p className='text-[13px] text-neutral-500'>{t('Nothing here.')}</p>
        ) : (
          <ul className='divide-y divide-black/[0.06]'>
            {results.map((record) => (
              <li key={`${record.thread_id}:${record.name}`}>
                <button type='button' onClick={() => props.onOpenThread(record.thread_id)} className='flex w-full items-center gap-3 py-2 text-left'>
                  <span className='min-w-0 flex-1'>
                    <span className='block truncate text-[14px] text-neutral-900'>{record.title}</span>
                    <span className='block truncate text-[12px] text-neutral-500'>{record.thread_title}</span>
                  </span>
                  {record.wait && record.state === 'open' && (
                    <span className='shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[12px] text-amber-700'>{t('Needs an answer')}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    ) : props.section === 'files' ? (
      <Files space={space} me={props.me} model={props.model} />
    ) : props.section === 'people' ? (
      <People space={space} boxRoles={boxRoles} />
    ) : editing ? (
      <SpaceForm
        me={props.me}
        initial={space}
        onSaved={() => {
          setEditing(false)
          load()
          window.dispatchEvent(new Event(SPACE_CHANGED))
        }}
        onCancel={() => setEditing(false)}
      />
    ) : (
      <Card title={space.name}>
        {space.goal && <p className='text-[14px] whitespace-pre-wrap text-neutral-700'>{space.goal}</p>}
        <p className='mt-2 text-[12px] text-neutral-500'>{space.visibility === 'workspace' ? t('Everyone in the team') : t('Only chosen members')}</p>
        {space.can_manage && (
          <div className='mt-3 flex gap-2'>
            <Button size='sm' onClick={() => setEditing(true)}>
              {t('Edit')}
            </Button>
            <Button size='sm' onClick={() => void archive()}>
              {t('Archive')}
            </Button>
          </div>
        )}
      </Card>
    )
  return <div className='@container grid grid-cols-[minmax(0,1fr)] gap-3 px-3 pb-6'>{body}</div>
}

/** A Space: its tasks as the conversation, and a composer to start the next one. The rest lives in its Box. */
export function SpacePage(props: {
  me: Me
  spaceId: string
  model: { value: string; options: string[]; onChange: (value: string) => void }
  onOpenThread: (id: string) => void
}) {
  const { t } = useTranslation()
  const { space } = useSpace(props.spaceId)
  const [people, setPeople] = useState<{ id: number; name: string; handle: string }[]>([])
  useEffect(() => {
    spaceApi.people(props.spaceId).then(
      (list) => setPeople(list.filter((person) => person.user_id !== props.me.id).map((person) => ({ id: person.user_id, name: person.name, handle: person.username }))),
      () => setPeople([])
    )
  }, [props.spaceId, props.me.id])
  const start = async (text: string, attachments: string[], mentions: number[]) => {
    if (!props.model.value) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    try {
      const created = await spaceApi.startTask(props.spaceId, text, attachments, props.model.value, mentions)
      props.onOpenThread(created.id)
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: t(message(error)) })
      return false
    }
  }

  if (!space) return <p className='px-6 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <div className='mx-auto flex min-h-full w-full max-w-3xl flex-col justify-end px-4 pb-4 md:px-6'>
          <div className='pt-6 pb-4 text-center'>
            <h2 className='text-[24px] font-semibold tracking-tight text-neutral-900'>{space.name}</h2>
            {space.goal && <p className='mx-auto mt-2 line-clamp-2 max-w-xl text-[14px] text-neutral-500'>{space.goal.split('\n')[0]}</p>}
          </div>
          {space.threads.length > 0 && (
            <ul className='mx-auto w-full max-w-xl'>
              {[...space.threads].reverse().map((task) => (
                <TaskRow key={task.id} task={task} onOpen={props.onOpenThread} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className='mx-auto w-full max-w-3xl px-4 pb-[max(env(safe-area-inset-bottom),1rem)] md:px-6'>
        {space.role === 'viewer' ? (
          <p className='px-1 text-[13px] text-neutral-500'>{t('You can view this space. Ask a manager to let you work in it.')}</p>
        ) : (
          <Composer running={false} onSend={start} onStop={() => undefined} model={props.model} people={people} />
        )}
      </div>
    </div>
  )
}
