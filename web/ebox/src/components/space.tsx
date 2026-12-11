import { ArrowLeft, CircleNotch, File, MagnifyingGlass, Question, Trash, UploadSimple, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { boxApi, spaceApi, spaceFileUrl, workspaceApi } from '../api'
import type { SpacePerson, SpaceRole } from '../api'
import type { Me, SpaceDetail, SpaceFile, SpaceInput, SpaceSearchHit, SpaceVisibility, TaskCard, WorkspaceMember } from '../api'
import { Button } from './button'
import { Composer } from './composer'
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
  const { t } = useTranslation()
  const [name, setName] = useState(props.initial?.name ?? '')
  const [goal, setGoal] = useState(props.initial?.goal ?? '')
  const [visibility, setVisibility] = useState<SpaceVisibility>(props.initial?.visibility ?? 'workspace')
  const [members, setMembers] = useState<number[]>(props.initial?.members ?? [props.me.id])
  const [team, setTeam] = useState<WorkspaceMember[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    workspaceApi.members().then(setTeam, () => setTeam([]))
  }, [])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const input: SpaceInput = { name, goal, visibility, members }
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
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Name')}
          <input className={field} value={name} maxLength={80} required placeholder={t('e.g. Q1 social insurance')} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className='grid gap-1 text-[13px] text-neutral-600'>
          {t('Goal')}
          <textarea
            className='min-h-20 w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-[#0a7cff]'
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
            <span className='mt-1 block size-2.5 rounded-full bg-emerald-500' aria-label={t('Done')} />
          )}
        </span>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[14px] text-neutral-900'>
            {task.number !== null && <span className='mr-1.5 text-[12px] text-neutral-400 tabular-nums'>#{task.number}</span>}
            {task.title}
          </span>
          <span className='block truncate text-[12px] text-neutral-500'>
            {task.waiting.length > 0
              ? t('Waiting: {{title}}', { title: task.waiting[0] })
              : [task.assignee_name, task.due_date && t('Due {{date}}', { date: task.due_date }), task.people.join(', '), new Date(task.updated_at).toLocaleString()]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        </span>
      </button>
    </li>
  )
}

/** The Space's shared folder: upload, find, download, and delete files. */
function Files(props: { space: SpaceDetail; me: Me }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<SpaceFile[] | null>(null)
  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SpaceSearchHit[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const load = useCallback(() => {
    spaceApi.files(props.space.id).then(setFiles, (error: unknown) => toast.error(t(message(error))))
  }, [props.space.id, t])
  useEffect(load, [load])
  // Documents are read into text in the background; refresh until they are.
  useEffect(() => {
    if (!files?.some((file) => file.status === 'processing')) return
    const timer = setTimeout(load, 4000)
    return () => clearTimeout(timer)
  }, [files, load])

  const upload = async (list: FileList | null) => {
    if (!list) return
    for (const file of Array.from(list)) {
      setUploading((count) => count + 1)
      try {
        await spaceApi.upload(props.space.id, file, folder)
      } catch (error) {
        toast.error(t('Could not upload {{name}}', { name: file.name }), { description: t(message(error)) })
      } finally {
        setUploading((count) => count - 1)
      }
    }
    load()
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
    if (!window.confirm(t('Delete {{name}}?', { name: file.path }))) return
    try {
      await spaceApi.removeFile(props.space.id, file.id)
      load()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  return (
    <Card
      title={t('Files')}
      description={t('Ebox reads every file here when it works on this space’s tasks. Up to 20 MB each.')}
    >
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
        <ul className='mt-3 divide-y divide-black/[0.06]'>
          {files.map((file) => (
            <li key={file.id} className='flex items-center gap-3 py-2'>
              <File size={16} className='shrink-0 text-neutral-400' />
              <a href={spaceFileUrl(props.space.id, file.id)} className='min-w-0 flex-1'>
                <span className='block truncate text-[14px] text-neutral-900'>{file.path}</span>
                <span className='block truncate text-[12px] text-neutral-500'>
                  {size(file.size)} · {file.uploader_name}
                  {file.status === 'processing' && ` · ${t('Reading…')}`}
                  {file.status === 'failed' && ` · ${t('Could not read the text')}`}
                </span>
              </a>
              {(file.uploaded_by === props.me.id || props.space.can_manage) && (
                <button
                  type='button'
                  aria-label={t('Delete file')}
                  className='rounded-full p-1.5 text-neutral-500 hover:bg-black/[0.05] hover:text-rose-600'
                  onClick={() => void remove(file)}
                >
                  <Trash size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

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
    <Card title={t('People')} description={t('Managers change the space and its Box, members work in it, viewers only read.')}>
      <ul className='divide-y divide-black/[0.06]'>
        {people.map((person) => (
          <li key={person.user_id} className='flex flex-wrap items-center gap-2 py-2'>
            <span className='min-w-0 flex-1 truncate text-[14px] text-neutral-900'>{person.name}</span>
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
              <label key={role.id} className='flex items-center gap-1 text-[13px] text-neutral-700'>
                <input
                  type='checkbox'
                  disabled={!manage}
                  checked={person.box_roles.includes(role.id)}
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

export function SpacePage(props: {
  me: Me
  spaceId: string
  model: string
  onOpenThread: (id: string) => void
  onBack: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [space, setSpace] = useState<SpaceDetail | null>(null)
  const [editing, setEditing] = useState(false)
  const [results, setResults] = useState<Awaited<ReturnType<typeof spaceApi.artifacts>>>([])
  const [boxRoles, setBoxRoles] = useState<{ id: string; label: string }[]>([])
  const load = useCallback(() => {
    spaceApi.get(props.spaceId).then(setSpace, (error: unknown) => toast.error(t(message(error))))
    boxApi.get(props.spaceId).then((box) => setBoxRoles(box.definition.roles), () => setBoxRoles([]))
    spaceApi.artifacts(props.spaceId).then(setResults, () => setResults([]))
  }, [props.spaceId, t])
  useEffect(load, [load])
  // Task cards follow their runs while anything is running or waiting.
  useEffect(() => {
    if (!space?.threads.some((task) => task.status === 'running')) return
    const timer = setTimeout(load, 5000)
    return () => clearTimeout(timer)
  }, [space, load])

  const start = async (text: string, attachments: string[]) => {
    if (!props.model) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    try {
      const created = await spaceApi.startTask(props.spaceId, text, attachments, props.model)
      props.onOpenThread(created.id)
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: t(message(error)) })
      return false
    }
  }
  const archive = async () => {
    if (!window.confirm(t('Archive this space? Its tasks and files are hidden from everyone.'))) return
    try {
      await spaceApi.archive(props.spaceId)
      props.onChanged()
      props.onBack()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }

  if (!space) return <p className='px-6 text-[13px] text-neutral-400'>{t('Loading…')}</p>
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl gap-4 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),2rem)] md:px-6'>
        <button type='button' onClick={props.onBack} className='flex items-center gap-1 text-[13px] text-neutral-500 hover:text-neutral-900'>
          <ArrowLeft size={14} />
          {t('Back to tasks')}
        </button>
        {editing ? (
          <SpaceForm
            me={props.me}
            initial={space}
            onSaved={() => {
              setEditing(false)
              load()
              props.onChanged()
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <section className='px-1'>
            <h2 className='text-[22px] font-semibold tracking-tight text-neutral-900'>{space.name}</h2>
            {space.goal && <p className='mt-1 text-[14px] whitespace-pre-wrap text-neutral-600'>{space.goal}</p>}
            <p className='mt-1 text-[12px] text-neutral-500'>
              {space.visibility === 'workspace' ? t('Everyone in the team') : t('Only chosen members')}
            </p>
            {space.can_manage && (
              <div className='mt-2 flex gap-2'>
                <Button size='sm' onClick={() => setEditing(true)}>
                  {t('Edit')}
                </Button>
                <Button size='sm' onClick={() => void archive()}>
                  {t('Archive')}
                </Button>
              </div>
            )}
          </section>
        )}
        {space.role === 'viewer' ? (
          <p className='px-1 text-[13px] text-neutral-500'>{t('You can view this space. Ask a manager to let you work in it.')}</p>
        ) : (
          <Composer running={false} onSend={start} onStop={() => undefined} />
        )}
        <Card title={t('Tasks')} description={t('Everyone who can see this space can open a task and write in it.')}>
          {space.threads.length === 0 ? (
            <p className='text-[13px] text-neutral-500'>{t('Start the first task above.')}</p>
          ) : (
            <ul>
              {space.threads.map((task) => (
                <TaskRow key={task.id} task={task} onOpen={props.onOpenThread} />
              ))}
            </ul>
          )}
        </Card>
        {results.length > 0 && (
          <Card title={t('Results')}>
            <ul className='divide-y divide-black/[0.06]'>
              {results.map((record) => (
                <li key={`${record.thread_id}:${record.name}`}>
                  <button
                    type='button'
                    onClick={() => props.onOpenThread(record.thread_id)}
                    className='flex w-full items-center gap-3 py-2 text-left'
                  >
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
          </Card>
        )}
        <Files space={space} me={props.me} />
        <People space={space} boxRoles={boxRoles} />
      </div>
    </div>
  )
}
