import { LockSimple, CalendarBlank, CircleNotch, Coins, FileText, Folder, FolderPlus, HourglassMedium, MagnifyingGlass, Translate, UploadSimple, WarningCircle } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { spaceApi, spaceFileUrl } from '../api'
import type { Me, SpaceDetail, SpaceFile, SpaceSearchHit } from '../api'
import { formatDate, formatDay } from '../format'
import { useFunding } from '../funding'
import { Avatar } from './avatar'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { Check } from './controls'
import { Countdown, daysUntil, KINDS, KindTile, leaf } from './file-kinds'
import { FileSheet } from './file-sheet'
import { TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'
import { toast } from './liquid-glass/glass-toast'

function reviewCount({ facts }: SpaceFile) {
  return (facts?.issues?.length ?? 0) + (facts?.checks?.filter((check) => check.status === 'review').length ?? 0)
}

function folderTree(files: SpaceFile[]): string[] {
  const folders = new Set<string>()
  for (const file of files) {
    const parts = file.path.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join('/'))
  }
  return [...folders].sort()
}

/** A folder as the server stores it: no empty, leading, or trailing parts. */
const normalize = (path: string) =>
  path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/')

/** One document as a card: what it is, what it says, and what in it needs attention. */
function FileCard(props: { file: SpaceFile; index: number; showFolder: boolean; onOpen: () => void }) {
  const { t } = useTranslation()
  const { file } = props
  const facts = file.facts
  const old = file.state === 'superseded'
  const next = facts?.due_dates.map((item) => item.date).filter((day) => daysUntil(day) >= 0).sort()[0]
  const issues = reviewCount(file)
  const reading = file.status === 'processing' || file.summary_state === 'reading'
  const waiting = useFunding().problem !== null
  const folder = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''
  return (
    <TrackerRow index={props.index}>
      <button
        type='button'
        onClick={props.onOpen}
        className={`flex h-full w-full flex-col gap-3 rounded-2xl border p-4 text-left transition-[translate,box-shadow,border-color] duration-(--motion-hover-out) ease-out [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:duration-(--motion-hover-in) [@media(hover:hover)]:hover:border-ink/[0.12] [@media(hover:hover)]:hover:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.25)] ${old ? 'border-dashed border-ink/[0.1] bg-neutral-50' : 'border-ink/[0.06] bg-surface'}`}
      >
        <span className={`flex items-start gap-3 ${old ? 'opacity-60' : ''}`}>
          <KindTile kind={facts?.kind} />
          <span className='min-w-0 flex-1'>
            <span className='line-clamp-1 text-[14px] font-semibold text-neutral-900'>
              {facts?.headline ? <TranslatedText text={facts.headline} /> : leaf(file.path)}
            </span>
            <span className='mt-0.5 flex items-center gap-1.5 text-[12px] text-neutral-500'>
              <span className='truncate'>{facts?.headline ? leaf(file.path) : t(KINDS[facts?.kind ?? 'other'].label)}</span>
              {file.version > 1 && <span className='shrink-0 rounded bg-ink/[0.05] px-1 text-[10px] font-semibold text-neutral-600'>v{file.version}</span>}
              {file.audience && file.audience.length > 0 && (
                <LockSimple size={12} weight='bold' className='shrink-0 text-neutral-500' aria-label={t('Only some roles can see this')} />
              )}
              {file.review === 'pending' && (
                <span className='flex shrink-0 items-center gap-0.5 rounded bg-amber-50 px-1 text-[10px] font-semibold text-amber-700'>
                  <Translate size={12} weight='bold' />
                  {t('Unreviewed')}
                </span>
              )}
            </span>
          </span>
        </span>

        {file.status === 'failed' ? (
          <span className='flex items-center gap-1.5 text-[13px] text-rose-600'>
            <WarningCircle size={14} />
            {t('Could not read the text')}
          </span>
        ) : reading ? (
          <span className='grid gap-1.5' aria-label={t('Ebox is reading it…')}>
            <span className='flex items-center gap-1.5 text-[12px] text-violet-600'>
              <span className='box-live size-1.5 rounded-full bg-violet-500' />
              {t('Ebox is reading it…')}
            </span>
            <span className='skeleton h-2.5 w-full rounded-full' />
            <span className='skeleton h-2.5 w-2/3 rounded-full' />
          </span>
        ) : file.summary_state === 'unread' ? (
          // Why and what to do are in the file itself, one tap away.
          waiting ? (
            <span className='flex items-center gap-1.5 text-[13px] text-amber-700'>
              <HourglassMedium size={14} weight='fill' />
              {t('Waiting for balance')}
            </span>
          ) : (
            <span className='flex items-center gap-1.5 text-[13px] text-neutral-500'>
              <WarningCircle size={14} />
              {t('Ebox has not read this yet')}
            </span>
          )
        ) : (
          file.summary && (
            <span className={`line-clamp-2 text-[13px] leading-relaxed text-neutral-600 ${old ? 'opacity-60' : ''}`}>
              <TranslatedText text={file.summary} />
            </span>
          )
        )}

        {(old || facts?.amount || next || issues > 0 || file.effective_from) && (
          <span className='flex flex-wrap gap-1.5'>
            {old ? (
              <span className='rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700'>
                {t('Replaced')}
                {file.superseded_by && ` → ${leaf(file.superseded_by)}`}
              </span>
            ) : (
              file.effective_from && (
                <span className='rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700'>{t('from {{date}}', { date: formatDay(file.effective_from) })}</span>
              )
            )}
            {facts?.amount && (
              <span className='flex items-center gap-1 rounded-full bg-ink/[0.04] px-2 py-0.5 text-[11px] font-medium text-neutral-700 tabular-nums'>
                <Coins size={12} weight='bold' />
                {facts.amount}
              </span>
            )}
            {next && !old && (
              <span className='flex items-center gap-1 rounded-full bg-ink/[0.04] py-0.5 pr-0.5 pl-2 text-[11px] font-medium text-neutral-700 tabular-nums'>
                <CalendarBlank size={12} weight='bold' />
                {formatDay(next)}
                <Countdown day={next} />
              </span>
            )}
            {issues > 0 && (
              <span className='flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700'>
                <WarningCircle size={12} weight='bold' />
                {t('{{count}} to check', { count: issues })}
              </span>
            )}
          </span>
        )}

        <span className='mt-auto flex items-center gap-1.5 border-t border-ink/[0.05] pt-2.5 text-[12px] text-neutral-400'>
          <Avatar id={file.uploaded_by} name={file.uploader_name} size='xs' ring={false} />
          <span className='truncate'>{file.uploader_name}</span>
          <span>·</span>
          <span className='shrink-0 tabular-nums'>{formatDate(file.created_at)}</span>
          {props.showFolder && folder && (
            <span className='ml-auto flex min-w-0 items-center gap-1 truncate'>
              <Folder size={12} className='shrink-0' />
              <span className='truncate'>{folder}</span>
            </span>
          )}
        </span>
      </button>
    </TrackerRow>
  )
}

/** The Space's shared folder: drop files in, see what each says and what needs attention, open one for its dates and versions. */
export function Files(props: { space: SpaceDetail; me: Me; model: string }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<SpaceFile[] | null>(null)
  const [folder, setFolder] = useState('')
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SpaceSearchHit[] | null>(null)
  const [uploading, setUploading] = useState(0)
  const [dragging, setDragging] = useState(false)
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

  const folders = files ? folderTree(files) : []
  const replaced = files?.filter((file) => file.state === 'superseded').length ?? 0
  const shown = (files ?? []).filter((file) => (showOld || file.state === 'active') && (!current || file.path.startsWith(`${current}/`)))
  const opened = files?.find((file) => file.id === openId)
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
        <form className='relative flex-[1_1_16rem]' onSubmit={(event) => void search(event)}>
          <MagnifyingGlass size={14} className='pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-400' />
          <input
            className='h-9 w-full rounded-full bg-ink/[0.05] pr-3 pl-9 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:bg-ink/[0.07]'
            value={query}
            placeholder={t('Search inside the files')}
            aria-label={t('Search inside the files')}
            onChange={(event) => {
              setQuery(event.target.value)
              if (!event.target.value) setHits(null)
            }}
          />
        </form>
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
                {current ? t('Into {{folder}}', { folder: current }) : t('Ebox reads each one and notes its dates and anything to check. Up to 20 MB.')}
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

      {hits && (
        <ul className='mt-3 grid gap-1 rounded-2xl bg-neutral-50 p-2 text-[13px]'>
          {hits.length === 0 && <li className='px-2 py-1.5 text-neutral-500'>{t('No file contains that.')}</li>}
          {hits.map((hit) => (
            <li key={`${hit.file_id}:${hit.line}`}>
              <a href={spaceFileUrl(props.space.id, hit.file_id)} className='block rounded-xl px-2 py-1.5 hover:bg-ink/[0.04]'>
                <span className='flex items-center gap-1.5 font-medium text-neutral-900'>
                  <FileText size={14} className='shrink-0 text-neutral-400' />
                  <span className='truncate'>{hit.path}</span>
                  {hit.line > 0 && <span className='shrink-0 font-normal text-neutral-400'>· {t('line {{line}}', { line: hit.line })}</span>}
                  {hit.old && <span className='shrink-0 rounded-full bg-amber-50 px-1.5 text-[11px] text-amber-700'>{t('Replaced')}</span>}
                </span>
                <span className='mt-0.5 block truncate pl-5 text-neutral-600'>{hit.text}</span>
              </a>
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
              {path ? path : t('All files')}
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
                placeholder={t('e.g. contracts/2026')}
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
        <ul className='mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
          {[0, 1, 2].map((index) => (
            <li key={index} className='skeleton h-40 rounded-2xl' />
          ))}
        </ul>
      ) : files.length === 0 ? (
        writer ? null : <p className='mt-4 text-[13px] text-neutral-500 [&:has(+ul:not(:empty))]:hidden'>{t('No files yet.')}</p>
      ) : shown.length === 0 ? (
        <p className='mt-4 rounded-2xl bg-neutral-50 px-4 py-6 text-center text-[13px] text-neutral-500 [&:has(+ul:not(:empty))]:hidden'>{newFolder !== null ? t('Drop files to start this folder.') : t('No files here.')}</p>
      ) : null}
      <ul className='mt-3 grid gap-3 empty:hidden sm:grid-cols-2 xl:grid-cols-3'>
        {/* Only live adds and removals animate: the first load and a change of folder or filter show the cards at rest (rule 9). */}
        <AnimatePresence key={`${current}|${showOld}`} initial={false}>
          {shown.map((file, index) => (
            <FileCard
              key={file.id}
              file={file}
              index={index}
              showFolder={!current}
              onOpen={() => setOpenId(file.id)}
            />
          ))}
        </AnimatePresence>
      </ul>

      {opened && (
        <FileSheet
          space={props.space}
          file={opened}
          files={files ?? []}
          model={props.model}
          onClose={() => setOpenId(null)}
          onChanged={load}
          onDelete={opened.uploaded_by === props.me.id || props.space.can_manage ? () => void remove(opened) : undefined}
        />
      )}
    </section>
  )
}
