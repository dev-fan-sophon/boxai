import { ArrowRight, CaretRight, CheckCircle, CircleNotch, FolderSimplePlus, LockSimple, UsersThree, X } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, spaceApi } from '../api'
import type { FileEdit, Filing } from '../api'
import { openFile } from '../open-file'
import { useTranslatedMap } from '../translation'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { Picker } from './controls'
import { folderOf, folderWords, leaf, TypeTile } from './file-kinds'
import { toast } from './liquid-glass/glass-toast'
import { TranslatedText } from './translatable'

const CARD = 'overflow-hidden rounded-[22px] border border-ink/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_12px_32px_-16px_rgba(0,0,0,0.18)]'

export type FoundFile = { space_id: string; space_name: string; file_id: string; path: string; mime: string }

/** Files Ebox found on the reader's desks: each opens in place. */
export function FoundFiles(props: { files: FoundFile[] }) {
  const { t, i18n } = useTranslation()
  return (
    <ul className='mt-2 grid gap-1 sm:grid-cols-2'>
      {props.files.map((file) => (
        <li key={file.file_id} className='min-w-0'>
          <button
            type='button'
            onClick={() => openFile({ space: file.space_id, file: file.file_id })}
            className='t-hover flex w-full items-center gap-2.5 rounded-xl bg-ink/[0.03] p-2 text-left hover:bg-ink/[0.06]'
          >
            <TypeTile name={file.path} />
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-[14px] font-medium text-neutral-900'>{leaf(file.path)}</span>
              <span className='block truncate text-[12px] text-neutral-500'>
                <TranslatedText text={file.space_name} />
                {folderOf(file.path) && ` › ${folderWords(folderOf(file.path), t, i18n.language)}`}
              </span>
            </span>
            <CaretRight size={12} className='shrink-0 text-neutral-400' />
          </button>
        </li>
      ))}
    </ul>
  )
}

const FEW = 5

/** Changes Ebox prepared for a file, before and after. They become its next version only when a person saves them. */
export function FileEditCard(props: { space: string; edit: string; readOnly: boolean }) {
  const { t } = useTranslation()
  const [edit, setEdit] = useState<FileEdit | 'gone' | null>(null)
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  useEffect(() => {
    const load = () => spaceApi.fileEdit(props.space, props.edit).then(setEdit, () => setEdit((current) => current ?? 'gone'))
    void load()
    // A colleague may decide on it too.
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [props.space, props.edit])
  if (edit === null) return <div className='skeleton mt-2.5 h-40 rounded-[22px]' aria-busy />
  if (edit === 'gone') return <p className='mt-2 text-[13px] text-neutral-500'>{t('The file is no longer there, or you cannot open it.')}</p>
  const decide = async (save: boolean) => {
    setBusy(true)
    try {
      setEdit(await spaceApi.decideEdit(props.space, props.edit, save))
      if (save) toast.success(t('Saved as version {{version}}', { version: edit.base_version + 1 }), { description: t('The version before is kept.') })
      window.dispatchEvent(new Event(SPACE_CHANGED))
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  const shown = all ? edit.changes : edit.changes.slice(0, FEW)
  return (
    <section aria-label={t('Changes to {{name}}', { name: leaf(edit.path) })} className={`mt-2.5 ${CARD}`}>
      <button type='button' onClick={() => openFile({ space: props.space, file: edit.file_id })} className='t-hover flex w-full items-center gap-3 p-3.5 text-left hover:bg-ink/[0.02]'>
        <TypeTile name={edit.path} />
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[15px] font-semibold text-neutral-950'>{leaf(edit.path)}</span>
          <span className='block truncate text-[12px] text-neutral-500'>{edit.note ? <TranslatedText text={edit.note} /> : t('{{count}} changes', { count: edit.changes.length })}</span>
        </span>
        <CaretRight size={12} className='shrink-0 text-neutral-400' />
      </button>
      <ol className='mx-3.5 divide-y divide-ink/[0.06] rounded-2xl bg-ink/[0.03]'>
        {shown.map((change, index) => (
          <li key={index} className='grid gap-1 px-3 py-2.5 text-[13px] leading-relaxed [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-start sm:gap-2.5'>
            {change.where && <span className='col-span-full text-[11px] font-medium text-neutral-500 tabular-nums'>{change.where}</span>}
            <span className='whitespace-pre-line text-neutral-500 line-through decoration-rose-400/70'>{change.before || t('Empty')}</span>
            <ArrowRight size={13} className='mt-1 hidden text-neutral-400 sm:block' />
            <span className='font-medium whitespace-pre-line text-emerald-800'>{change.after || t('Empty')}</span>
          </li>
        ))}
      </ol>
      {edit.changes.length > shown.length && (
        <button type='button' onClick={() => setAll(true)} className='t-press mx-3.5 mt-1 min-h-8 rounded-lg px-2 text-[12px] text-neutral-500 hover:bg-ink/[0.05]'>
          {t('{{count}} more', { count: edit.changes.length - shown.length })}
        </button>
      )}
      <footer className='flex flex-wrap items-center gap-2 p-3.5'>
        {edit.state === 'saved' ? (
          <p className='flex items-center gap-1.5 text-[13px] font-medium text-emerald-700'>
            <CheckCircle size={16} weight='fill' />
            {t('{{name}} saved it as version {{version}}', { name: edit.decided_by ?? '', version: edit.base_version + 1 })}
          </p>
        ) : edit.state === 'dismissed' ? (
          <p className='text-[13px] text-neutral-500'>{t('Not saved. The file is as it was.')}</p>
        ) : !edit.can_decide || props.readOnly ? (
          <p className='text-[13px] text-neutral-500'>{edit.rule ? t('It applies once an admin of your team confirms it.') : t('Waiting for someone who can write on this desk.')}</p>
        ) : (
          <>
            <Button variant='primary' disabled={busy} onClick={() => void decide(true)}>
              {busy && <CircleNotch size={15} className='t-spinner mr-1.5 animate-spin' />}
              {edit.rule ? t('Confirm the change') : t('Save as a new version')}
            </Button>
            <Button disabled={busy} onClick={() => void decide(false)}>
              {t('Don’t save')}
            </Button>
          </>
        )}
      </footer>
    </section>
  )
}

/**
 * Where a private conversation would go, what goes with it, and who could read it from then on. Ebox may
 * offer it, or its owner opens it; only the owner moves it.
 */
export function FilingCard(props: { threadId: string; running: boolean; onMoved: (space: string) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const { threadId } = props
  const [space, setSpace] = useState<string | null>(null)
  const [filing, setFiling] = useState<Filing | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    api.filing(threadId, space ?? undefined).then(
      (next) => {
        if (!current) return
        setFiling(next)
        if (next.view) setSpace(next.view.space.id)
      },
      (error: unknown) => current && toast.error(t(message(error)))
    )
    return () => {
      current = false
    }
  }, [threadId, space, t])
  const tr = useTranslatedMap(filing?.desks.map((desk) => desk.name) ?? [])
  const view = filing?.view && filing.view.space.id === space ? filing.view : null
  const move = async () => {
    setBusy(true)
    try {
      await api.fileThread(threadId, space!)
      props.onMoved(tr(view!.space.name))
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(false)
    }
  }
  return (
    <section aria-label={t('Move this conversation to a desk')} className={`box-reveal mt-5 ${CARD}`}>
      <header className='flex items-center gap-3 p-4 pb-3'>
        <span className='flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#0a7cff]/10 text-[#0a7cff]'>
          <FolderSimplePlus size={20} weight='duotone' />
        </span>
        <h3 className='min-w-0 flex-1 text-[16px] font-semibold text-neutral-950'>{t('Move this conversation to a desk')}</h3>
        <button type='button' aria-label={t('Not now')} onClick={props.onClose} className='t-press t-press--icon -mt-3 -mr-1 rounded-full p-2 text-neutral-400 hover:bg-ink/[0.05] hover:text-neutral-800'>
          <X size={14} />
        </button>
      </header>
      <div className='grid gap-3 px-4'>
        <Picker
          label={t('Desk')}
          className='h-11 w-full'
          placeholder={t('Choose a desk')}
          value={space}
          disabled={!filing || busy}
          onChange={setSpace}
          options={(filing?.desks ?? []).map((desk) => ({ value: desk.id, label: tr(desk.name) }))}
        />
        {view && view.files.length > 0 && (
          <ul className='flex flex-wrap gap-1.5'>
            {view.files.slice(0, 8).map((name, index) => (
              <li key={index} className='flex max-w-full items-center gap-2 rounded-xl bg-ink/[0.04] py-1 pr-3 pl-1 text-[13px] text-neutral-800'>
                <span className='scale-75'>
                  <TypeTile name={name} />
                </span>
                <span className='truncate'>{name}</span>
              </li>
            ))}
            {view.files.length > 8 && <li className='self-center text-[12px] text-neutral-500 tabular-nums'>+{view.files.length - 8}</li>}
          </ul>
        )}
        {view && (
          <p className='flex items-start gap-2 rounded-2xl bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900'>
            {view.readers === 'own' ? <LockSimple size={16} className='mt-0.5 shrink-0' /> : <UsersThree size={16} className='mt-0.5 shrink-0' />}
            {view.readers === 'own'
              ? t('Only you and the desk’s managers will see the conversation.')
              : view.restricted
                ? t('The people chosen for this desk will see the whole conversation and its files.')
                : t('Everyone in the team will see the whole conversation and its files.')}
          </p>
        )}
      </div>
      <footer className='flex flex-wrap gap-2 p-4'>
        <Button variant='primary' disabled={!view || busy || props.running} onClick={() => void move()}>
          {busy && <CircleNotch size={15} className='t-spinner mr-1.5 animate-spin' />}
          {t('Move it there')}
        </Button>
        <Button disabled={busy} onClick={props.onClose}>
          {t('Not now')}
        </Button>
      </footer>
    </section>
  )
}
