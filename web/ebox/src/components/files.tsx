import { LockSimple, CalendarBlank, CaretRight, CircleNotch, FileText, Folder, FolderOpen, FolderPlus, MagnifyingGlass, SealCheck, SquaresFour, Translate, UploadSimple, WarningCircle } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { api, spaceApi, spaceFileUrl } from '../api'
import type { Space, SpaceDetail, SpaceFile, SpaceSearchHit, TeamFile } from '../api'
import { formatDate } from '../format'
import { useFunding } from '../funding'
import { openFile } from '../open-file'
import { Avatar } from './avatar'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { Check } from './controls'
import { Countdown, daysUntil, fileType, folderOf, folderWords, KINDS, KindTile, leaf, TypeTile } from './file-kinds'
import type { FileType } from './file-kinds'
import { TEMPLATE_LOOKS } from './space'
import { SubtleNumber } from './subtle-number'
import { TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

function reviewCount({ facts }: SpaceFile) {
  return (facts?.issues?.length ?? 0) + (facts?.checks?.filter((check) => check.status === 'review').length ?? 0)
}

/** A folder as the server stores it: no empty, leading, or trailing parts. */
const normalize = (path: string) =>
  path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/')

/** One file as a row: what it is, who brought it, and what in it needs attention. */
function FileRow(props: { file: SpaceFile; space: string; index: number; /** Its folder, where rows are not already under it. */ showFolder?: boolean }) {
  const { t, i18n } = useTranslation()
  const { file } = props
  const facts = file.facts
  const old = file.state === 'superseded'
  const next = facts?.due_dates.map((item) => item.date).filter((day) => daysUntil(day) >= 0).sort()[0]
  const issues = reviewCount(file)
  const reading = file.status === 'processing' || file.summary_state === 'reading'
  const waiting = useFunding().problem !== null
  const name = leaf(file.path)
  const folder = folderOf(file.path)
  const chip = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium'
  return (
    <TrackerRow index={props.index}>
      <button
        type='button'
        onClick={() => openFile({ space: props.space, file: file.id })}
        className={`t-hover flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-left [@media(hover:hover)]:hover:bg-ink/[0.04] ${old ? 'opacity-60' : ''}`}
      >
        <TypeTile name={name} picture={fileType(name) === 'image' ? spaceFileUrl(props.space, file.id) : undefined} />
        <span className='min-w-0 flex-1'>
          <span className='flex items-center gap-1.5'>
            <span className='truncate text-[14px] font-medium text-neutral-900'>{name}</span>
            {file.version > 1 && <span className='shrink-0 rounded bg-ink/[0.05] px-1 text-[10px] font-semibold text-neutral-600'>v{file.version}</span>}
            {(file.audience?.length ?? 0) > 0 && <LockSimple size={12} weight='bold' className='shrink-0 text-neutral-500' aria-label={t('Only some roles can see this')} />}
          </span>
          <span className='block truncate text-[12px] text-neutral-500'>
            {reading ? (
              <span className='t-shimmer text-violet-600'>{t('Ebox is reading it…')}</span>
            ) : (
              <>
                {props.showFolder && folder && `${folderWords(folder, t, i18n.language)} · `}
                {facts?.headline ? <TranslatedText text={facts.headline} /> : t(KINDS[facts?.kind ?? 'other'].label)}
              </>
            )}
          </span>
        </span>
        <span className='flex max-w-[45%] shrink-0 flex-wrap items-center justify-end gap-1.5'>
          {file.kept_at && (
            <span className={`${chip} bg-emerald-50 text-emerald-700`} title={t('Approved · kept for good')}>
              <SealCheck size={12} weight='fill' />
              <span className='max-sm:hidden'>{t('Approved · kept for good')}</span>
            </span>
          )}
          {old && <span className={`${chip} bg-amber-50 text-amber-700`}>{t('Replaced')}</span>}
          {file.review === 'pending' && (
            <span className={`${chip} bg-amber-50 text-amber-700`}>
              <Translate size={12} weight='bold' />
              {t('Unreviewed')}
            </span>
          )}
          {file.status === 'failed' ? (
            <span className={`${chip} bg-rose-50 text-rose-700`}>
              <WarningCircle size={12} weight='bold' />
              {t('Could not read the text')}
            </span>
          ) : (
            // Why, and what to do, are in the file itself, one tap away.
            file.summary_state === 'unread' && <span className={`${chip} ${waiting ? 'bg-amber-50 text-amber-700' : 'bg-ink/[0.05] text-neutral-600'}`}>{waiting ? t('Waiting for balance') : t('Not read yet')}</span>
          )}
          {issues > 0 && !old && (
            <span className={`${chip} bg-rose-50 text-rose-700`} title={t('{{count}} to check', { count: issues })}>
              <WarningCircle size={12} weight='bold' />
              <span className='sm:hidden' aria-hidden>
                {issues}
              </span>
              <span className='max-sm:sr-only'>{t('{{count}} to check', { count: issues })}</span>
            </span>
          )}
          {next && !old && <Countdown day={next} />}
        </span>
        <span className='hidden w-36 shrink-0 items-center gap-1.5 text-[12px] text-neutral-500 md:flex'>
          <Avatar id={file.uploaded_by} name={file.uploader_name} size='xs' ring={false} />
          <span className='min-w-0 truncate'>{file.uploader_name}</span>
          <span className='ml-auto shrink-0 tabular-nums'>{formatDate(file.created_at)}</span>
        </span>
      </button>
    </TrackerRow>
  )
}

/** The latest month first where folders are months, the rest by name; files in no folder come last. */
const byFolder = (a: string, b: string) => {
  if (!a || !b) return a ? -1 : b ? 1 : 0
  const months = /^(.*\/)?\d{4}-\d{2}$/
  return months.test(a) && months.test(b) ? b.localeCompare(a) : a.localeCompare(b)
}

const says = (file: SpaceFile, words: string) => `${file.path} ${file.facts?.headline ?? ''} ${file.summary ?? ''}`.toLowerCase().includes(words)

const TYPES: { id: FileType; label: string }[] = [
  { id: 'sheet', label: 'Excel' },
  { id: 'document', label: 'Word' },
  { id: 'pdf', label: 'PDF' },
  { id: 'image', label: 'Pictures' },
  { id: 'other', label: 'Other' },
]
const FEW = 6
const chipOf = (on: boolean) => `t-press flex min-h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${on ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.04] text-neutral-700 hover:bg-ink/[0.07]'}`

/** Every file the reader can open, under the desk it lies on. */
export function AllFiles(props: { meId: number; spaces: Space[]; onOpenDesk: (id: string) => void }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<TeamFile[] | null>(null)
  const [query, setQuery] = useState('')
  const [type, setType] = useState<FileType | null>(null)
  const [mine, setMine] = useState(false)
  const [open, setOpen] = useState<string[]>([])
  const load = useCallback(() => void api.files().then(setFiles, (error: unknown) => toast.error(t(message(error)))), [t])
  useEffect(load, [load])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  const words = query.trim().toLowerCase()
  const active = (files ?? []).filter((file) => file.state === 'active')
  const shown = active.filter((file) => (!mine || file.uploaded_by === props.meId) && (!type || fileType(file.path) === type) && (!words || says(file, words)))
  const added = active.filter((file) => file.uploaded_by === props.meId).length
  const desks = [...new Map(shown.map((file) => [file.space.id, file.space])).values()]
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-10 md:px-8'>
        <header className='flex flex-wrap items-center gap-x-4 gap-y-3'>
          <h1 className='flex-1 text-[22px] font-semibold tracking-[-0.02em] whitespace-nowrap text-neutral-950 md:text-[26px]'>
            {t('All files')}
            {files && <SubtleNumber value={active.length} className='ml-2 text-[16px] font-normal text-neutral-500' />}
          </h1>
          <label className='flex h-10 min-w-0 flex-[1_1_16rem] items-center gap-2 rounded-full bg-ink/[0.05] px-3.5 text-neutral-500 focus-within:ring-2 focus-within:ring-[#0a7cff]/40'>
            <MagnifyingGlass size={15} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('File name or what it is about')} aria-label={t('File name or what it is about')} className='min-w-0 flex-1 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-500' />
          </label>
        </header>
        <div className='flex gap-1.5 overflow-x-auto'>
          {added > 0 && (
            <button type='button' aria-pressed={mine} onClick={() => setMine(!mine)} className={chipOf(mine)}>
              {t('Added by me')}
              <span className='tabular-nums opacity-60'>{added}</span>
            </button>
          )}
          {TYPES.map((item) => {
            const count = active.filter((file) => fileType(file.path) === item.id).length
            return count > 0 ? (
              <button key={item.id} type='button' aria-pressed={type === item.id} onClick={() => setType(type === item.id ? null : item.id)} className={chipOf(type === item.id)}>
                {t(item.label)}
                <span className='tabular-nums opacity-60'>{count}</span>
              </button>
            ) : null
          })}
        </div>
        {files === null && <div className='skeleton h-72 rounded-[20px]' aria-busy />}
        {files && shown.length === 0 && (
          <div className='grid justify-items-center gap-2 py-16 text-center text-[14px] text-neutral-500'>
            <FolderOpen size={40} weight='duotone' className='text-neutral-400' />
            {active.length === 0 ? t('Files from every desk show here once someone adds one.') : t('No file matches.')}
          </div>
        )}
        {desks.map((desk) => {
          const own = shown.filter((file) => file.space.id === desk.id)
          const template = props.spaces.find((space) => space.id === desk.id)?.template
          const look = (template && TEMPLATE_LOOKS[template]) || { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }
          const all = open.includes(desk.id) || words !== '' || own.length <= FEW + 1
          return (
            <section key={desk.id} className='rounded-[20px] border border-ink/[0.06] bg-surface p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]'>
              <button type='button' onClick={() => props.onOpenDesk(desk.id)} className='t-hover mb-1 flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left [@media(hover:hover)]:hover:bg-ink/[0.04]'>
                <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${look.tone}`}>
                  <look.icon size={16} />
                </span>
                <span className='min-w-0 truncate text-[14px] font-semibold text-neutral-900'>
                  <TranslatedText text={desk.name} />
                </span>
                <span className='text-[13px] text-neutral-500 tabular-nums'>{own.length}</span>
                <CaretRight size={12} className='ml-auto text-neutral-400' />
              </button>
              <ul>
                {(all ? own : own.slice(0, FEW)).map((file, index) => (
                  <FileRow key={file.id} file={file} space={desk.id} index={index} showFolder />
                ))}
              </ul>
              {!all && (
                <button type='button' onClick={() => setOpen([...open, desk.id])} className='t-hover min-h-10 w-full rounded-xl text-[13px] text-neutral-500 [@media(hover:hover)]:hover:bg-ink/[0.04]'>
                  {t('{{count}} more', { count: own.length - FEW })}
                </button>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** The Space's shared folder: drop files in, see what each says and what needs attention, open one for its dates and versions. */
export function Files(props: { space: SpaceDetail }) {
  const { t, i18n } = useTranslation()
  const [files, setFiles] = useState<SpaceFile[] | null>(null)
  const [folder, setFolder] = useState('')
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SpaceSearchHit[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [showOld, setShowOld] = useState(false)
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
  // Documents that waited for balance are being read again once it is back.
  const { restored } = useFunding()
  useEffect(load, [load, restored])
  useEffect(() => {
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  // Documents are read and summarized in the background; refresh until they are.
  useEffect(() => {
    if (!files?.some((file) => file.status === 'processing' || file.summary_state === 'reading')) return
    const timer = setTimeout(load, 4000)
    return () => clearTimeout(timer)
  }, [files, load])

  const current = normalize(newFolder ?? folder)
  const upload = async (list: FileList | File[] | null) => {
    if (!list) return
    for (const file of Array.from(list)) {
      setUploading((count) => count + 1)
      try {
        const added = await spaceApi.upload(props.space.id, file, current)
        if (added.version > 1) toast.success(t('{{name}} is now version {{version}}', { name: leaf(added.path), version: added.version }))
        if (added.candidates.length > 0) setQuestions((items) => [...items, ...added.candidates.map((old) => ({ file: added, old }))])
      } catch (error) {
        toast.error(t('Could not upload {{name}}', { name: file.name }), { description: t(message(error)) })
      } finally {
        setUploading((count) => count - 1)
      }
    }
    if (newFolder !== null) {
      setFolder(current)
      setNewFolder(null)
    }
    window.dispatchEvent(new Event(SPACE_CHANGED))
  }
  const drop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    if (writer) void upload(event.dataTransfer.files)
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
  // Names match as one types; what the files say follows a moment later.
  useEffect(() => {
    const words = query.trim()
    if (!words) return setHits(null)
    let current = true
    const timer = setTimeout(() => spaceApi.search(props.space.id, words).then((found) => current && setHits(found.filter((hit) => hit.line > 0)), () => undefined), 350)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query, props.space.id])

  const folders = [...new Set((files ?? []).flatMap((file) => (file.path.includes('/') ? [file.path.split('/')[0]!] : [])))].sort()
  const replaced = files?.filter((file) => file.state === 'superseded').length ?? 0
  const words = query.trim().toLowerCase()
  const shown = (files ?? []).filter((file) => (showOld || file.state === 'active') && (!current || file.path.startsWith(`${current}/`)) && (!words || says(file, words)))
  const groups = [...new Set(shown.map((file) => folderOf(file.path)))].sort(byFolder)
  const flagged = (files ?? []).filter((file) => file.state === 'active' && reviewCount(file) > 0).length
  const coming = (files ?? []).filter((file) => file.state === 'active' && file.facts?.due_dates.some((item) => { const days = daysUntil(item.date); return days >= 0 && days <= 30 })).length
  return (
    <section
      className={`t-hover relative rounded-[20px] border bg-surface p-4 md:p-5 ${dragging ? 'border-[#0a7cff] shadow-[0_0_0_4px_rgba(10,124,255,0.12)]' : 'border-ink/[0.06]'}`}
      onDragOver={(event) => {
        if (!writer) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={drop}
    >
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <div className='min-w-0 flex-[1_1_14rem]'>
          <h2 className='text-[15px] font-semibold text-neutral-900'>{t('Files')}</h2>
          <p className='mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-neutral-500'>
            <span>{t('{{count}} in force', { count: (files ?? []).filter((file) => file.state === 'active').length })}</span>
            {coming > 0 && (
              <span className='flex items-center gap-1 text-amber-700'>
                <CalendarBlank size={12} weight='bold' />
                {t('{{count}} with dates in 30 days', { count: coming })}
              </span>
            )}
            {flagged > 0 && (
              <span className='flex items-center gap-1 text-rose-600'>
                <WarningCircle size={12} weight='bold' />
                {t('{{count}} with something to check', { count: flagged })}
              </span>
            )}
          </p>
        </div>
        <div className='relative flex-[1_1_16rem]'>
          <MagnifyingGlass size={14} className='pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-400' />
          <input
            className='h-9 w-full rounded-full bg-ink/[0.05] pr-3 pl-9 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:bg-ink/[0.07]'
            value={query}
            placeholder={t('Search inside the files')}
            aria-label={t('Search inside the files')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      {writer && (
        <>
          <input ref={picker} type='file' multiple className='hidden' onChange={(event) => void upload(event.target.files).then(() => (event.target.value = ''))} />
          <button
            type='button'
            onClick={() => picker.current?.click()}
            disabled={uploading > 0}
            className={`t-hover mt-4 flex w-full items-center gap-3 rounded-2xl border-[1.5px] border-dashed px-4 py-3.5 text-left ${dragging ? 'border-[#0a7cff] bg-sky-50' : 'border-ink/[0.12] bg-neutral-50/60 [@media(hover:hover)]:hover:border-ink/[0.2] [@media(hover:hover)]:hover:bg-neutral-50'}`}
          >
            <span className={`t-hover flex size-9 shrink-0 items-center justify-center rounded-xl ${dragging ? 'bg-[#0a7cff] text-white' : 'bg-surface text-neutral-600 shadow-sm'}`}>
              {uploading > 0 ? <CircleNotch size={16} className='t-spinner animate-spin' /> : <UploadSimple size={16} />}
            </span>
            <span className='min-w-0 flex-1'>
              <span className='block text-[14px] font-medium text-neutral-900'>
                {uploading > 0 ? t('Uploading {{count}}…', { count: uploading }) : dragging ? t('Drop to upload') : t('Drop files here, or choose them')}
              </span>
              <span className='block truncate text-[12px] text-neutral-500'>
                {current ? t('Into {{folder}}', { folder: folderWords(current, t, i18n.language) }) : t('Ebox reads each one and notes its dates and anything to check. Up to 20 MB.')}
              </span>
            </span>
          </button>
        </>
      )}

      {questions.map((question) => (
        <div key={`${question.file.id}-${question.old.id}`} className='box-reveal mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-sky-50 p-3 text-[13px]'>
          <span className='flex min-w-0 flex-[1_1_16rem] items-center gap-3'>
            <KindTile kind={question.file.facts?.kind} />
            <span className='min-w-0'>
              <span className='block font-medium text-sky-900'>{t('Does {{new}} replace {{old}}?', { new: leaf(question.file.path), old: leaf(question.old.path) })}</span>
              <span className='block text-[12px] text-sky-700'>{t('If it does, Ebox stops using the old one unless asked about the past.')}</span>
            </span>
          </span>
          <span className='flex gap-2'>
            <Button size='sm' variant='primary' onClick={() => void answer(question, true)}>
              {t('Yes, it replaces it')}
            </Button>
            <Button size='sm' onClick={() => void answer(question, false)}>
              {t('No, both apply')}
            </Button>
          </span>
        </div>
      ))}

      {hits && hits.length > 0 && (
        <ul className='mt-3 grid gap-1 rounded-2xl bg-neutral-50 p-2 text-[13px]'>
          {hits.map((hit) => (
            <li key={`${hit.file_id}:${hit.line}`}>
              <button type='button' onClick={() => openFile({ space: props.space.id, file: hit.file_id })} className='block w-full rounded-xl px-2 py-1.5 text-left hover:bg-ink/[0.04]'>
                <span className='flex items-center gap-1.5 font-medium text-neutral-900'>
                  <FileText size={14} className='shrink-0 text-neutral-400' />
                  <span className='truncate'>{leaf(hit.path)}</span>
                  {hit.line > 0 && <span className='shrink-0 font-normal text-neutral-400'>· {t('line {{line}}', { line: hit.line })}</span>}
                  {hit.old && <span className='shrink-0 rounded-full bg-amber-50 px-1.5 text-[11px] text-amber-700'>{t('Replaced')}</span>}
                </span>
                <span className='mt-0.5 block truncate pl-5 text-neutral-600'>{hit.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(folders.length > 0 || writer || replaced > 0) && files && files.length > 0 && (
        <nav aria-label={t('Folders')} className='mt-4 flex items-center gap-1.5 overflow-x-auto pb-1'>
          {['', ...folders].map((path) => (
            <button
              key={path || '/'}
              type='button'
              aria-current={newFolder === null && folder === path}
              onClick={() => {
                setNewFolder(null)
                setFolder(path)
              }}
              className={`t-press flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium ${newFolder === null && folder === path ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.04] text-neutral-700 hover:bg-ink/[0.07]'}`}
            >
              <Folder size={14} weight={newFolder === null && folder === path ? 'fill' : 'regular'} />
              {path ? folderWords(path, t, i18n.language) : t('All files')}
              <span className='tabular-nums opacity-60'>{(files ?? []).filter((file) => file.state === 'active' && (!path || file.path.startsWith(`${path}/`))).length}</span>
            </button>
          ))}
          {writer &&
            (newFolder === null ? (
              <button
                type='button'
                onClick={() => setNewFolder('')}
                className='t-press flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-800'
              >
                <FolderPlus size={14} />
                {t('New folder')}
              </button>
            ) : (
              <input
                autoFocus
                className='h-8 w-44 shrink-0 rounded-full border border-[#0a7cff] bg-surface px-3 text-[13px] outline-none'
                placeholder={t('Folder name')}
                value={newFolder}
                onChange={(event) => setNewFolder(event.target.value)}
                onKeyDown={(event) => event.key === 'Escape' && setNewFolder(null)}
                onBlur={() => !newFolder?.trim() && setNewFolder(null)}
              />
            ))}
          {replaced > 0 && (
            <span className='ml-auto shrink-0 pl-2'>
              <Check checked={showOld} onChange={setShowOld}>
                {t('Show replaced ({{count}})', { count: replaced })}
              </Check>
            </span>
          )}
        </nav>
      )}

      {files === null ? (
        <div className='skeleton mt-3 h-56 rounded-2xl' aria-busy />
      ) : files.length === 0 ? (
        writer ? null : <p className='mt-4 text-[13px] text-neutral-500'>{t('No files yet.')}</p>
      ) : shown.length === 0 && !hits?.length ? (
        <p className='mt-4 rounded-2xl bg-neutral-50 px-4 py-6 text-center text-[13px] text-neutral-500'>{newFolder !== null ? t('Drop files to start this folder.') : t('No files here.')}</p>
      ) : null}
      {groups.map((group) => (
        <section key={group} className='mt-3'>
          {(groups.length > 1 || group !== current) && (
            <h3 className='flex items-center gap-1.5 px-2 pb-1 text-[12px] font-medium text-neutral-500'>
              <Folder size={13} weight='fill' className='text-neutral-400' />
              {group ? folderWords(group, t, i18n.language) : t('No folder')}
            </h3>
          )}
          <ul>
            {/* Only live adds and removals animate: the first load and a change of folder or filter show the rows at rest (rule 9). */}
            <AnimatePresence key={`${current}|${showOld}|${words}`} initial={false}>
              {shown.filter((file) => folderOf(file.path) === group).map((file, index) => (
                <FileRow key={file.id} file={file} space={props.space.id} index={index} />
              ))}
            </AnimatePresence>
          </ul>
        </section>
      ))}
    </section>
  )
}
