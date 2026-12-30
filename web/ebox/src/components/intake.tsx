import { ArrowUpRight, CheckCircle, CircleNotch, CloudArrowUp, FolderSimple, Sparkle, WarningCircle, X } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../api'
import type { Me } from '../api'
import { portalApi } from '../api-portal'
import type { IntakeItem, IntakeSuggestion } from '../api-portal'
import { useTranslatedMap } from '../translation'
import { Button } from './button'
import { Picker } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { openFile } from '../open-file'
import { folderWords, TypeTile } from './file-kinds'
import { TrackerRow, reduced } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * One place to drop any file. Ebox reads each one and files it into the Space and folder it
 * belongs in when it is sure; otherwise the file waits as a card with its best guess, and the
 * person files it with one tap or picks another place.
 */

type Place = { id: string; name: string; folders: string[] }
type Sending = { key: string; name: string }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A desk and folder in the reader's words. */
function useWhere() {
  const { t, i18n } = useTranslation()
  return (space: string, folder: string | null) => (folder ? `${space} › ${folderWords(folder, t, i18n.language)}` : space)
}

function Meter(props: { value: number }) {
  const percent = Math.round(props.value * 100)
  const tone = props.value >= 0.8 ? 'bg-emerald-500' : props.value >= 0.5 ? 'bg-amber-500' : 'bg-neutral-400'
  return (
    <span className='inline-flex items-center gap-1.5 text-[11px] text-neutral-500 tabular-nums' aria-label={`${percent}%`}>
      <span className='h-1.5 w-12 overflow-hidden rounded-full bg-ink/[0.08]'>
        <span className={`block h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
      </span>
      {percent}%
    </span>
  )
}

function AboutTag(props: { about: IntakeSuggestion['about'] }) {
  const { t } = useTranslation()
  if (props.about === 'file') return null
  return (
    <span className='rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700'>
      {props.about === 'record' ? t('About a person or record') : t('Needs a task')}
    </span>
  )
}

/** A file waiting for the person: Ebox's best guess as one big button, the others as chips, or any place by hand. */
function PendingCard(props: { item: IntakeItem; places: Place[]; onDone: (item: IntakeItem) => void; onDismiss: () => void }) {
  const { t, i18n } = useTranslation()
  const where = useWhere()
  const { item } = props
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  const [space, setSpace] = useState<string | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [top, ...others] = item.suggestions
  const file = async (spaceId: string, folderPath: string) => {
    setBusy(true)
    try {
      props.onDone(await portalApi.confirm(item.id, spaceId, folderPath))
    } catch (error) {
      toast.error(t('Could not file it'), { description: t(message(error)) })
    } finally {
      setBusy(false)
    }
  }
  const chosen = props.places.find((place) => place.id === space)
  return (
    <div className='grid gap-3'>
      {item.summary && <p className='text-[13px] text-neutral-600'><TranslatedText text={item.summary} /></p>}
      {top ? (
        <div className='flex flex-wrap items-center gap-2'>
          <Button variant='primary' disabled={busy} className='gap-1.5' onClick={() => void file(top.space_id, top.folder)}>
            <FolderSimple size={16} weight='fill' />
            {t('File in {{place}}', { place: where(top.space_name, top.folder) })}
          </Button>
          <Meter value={top.confidence} />
          <AboutTag about={top.about} />
        </div>
      ) : (
        <p className='text-[13px] text-amber-700'>{t(item.error ?? 'Ebox is not sure where this goes. Choose a place.')}</p>
      )}
      {(others.length > 0 || props.places.length > 0) && (
        <div className='flex flex-wrap items-center gap-1.5'>
          {others.map((other) => (
            <button
              key={`${other.space_id}/${other.folder}`}
              type='button'
              disabled={busy}
              onClick={() => void file(other.space_id, other.folder)}
              className='t-press inline-flex items-center gap-1 rounded-full bg-ink/[0.05] px-3 py-1 text-[12px] text-neutral-700 hover:bg-ink/[0.09] disabled:opacity-50'
            >
              {where(other.space_name, other.folder)}
              <span className='text-neutral-400 tabular-nums'>{Math.round(other.confidence * 100)}%</span>
            </button>
          ))}
          {!manual && props.places.length > 0 && (
            <button type='button' onClick={() => setManual(true)} className='t-press rounded-full px-3 py-1 text-[12px] text-[#0a7cff] hover:bg-[#0a7cff]/10'>
              {t('Somewhere else…')}
            </button>
          )}
        </div>
      )}
      {manual && (
        <div className='flex flex-wrap items-center gap-2'>
          <Picker
            label={t('Space')}
            className='w-44'
            placeholder={t('Choose a Space')}
            value={space}
            onChange={(next) => {
              setSpace(next)
              setFolder(null)
            }}
            options={props.places.map((place) => ({ value: place.id, label: place.name }))}
          />
          {chosen && (
            <Picker
              label={t('Folder')}
              className='w-40'
              placeholder={t('Top folder')}
              value={folder}
              onChange={setFolder}
              options={[{ value: '', label: t('Top folder') }, ...chosen.folders.map((path) => ({ value: path, label: folderWords(path, t, i18n.language) }))]}
            />
          )}
          <Button size='sm' variant='primary' disabled={!space || busy} onClick={() => space && void file(space, folder ?? '')}>
            {t('File it')}
          </Button>
        </div>
      )}
      <div>
        <button type='button' onClick={props.onDismiss} className='text-[12px] text-neutral-400 hover:text-neutral-700'>
          {t('Not needed')}
        </button>
      </div>
    </div>
  )
}

function ItemCard(props: { item: IntakeItem; places: Place[]; onChanged: (item: IntakeItem | null) => void; onOpenSpace: (id: string) => void; onRules: () => void }) {
  const { t } = useTranslation()
  const where = useWhere()
  const { item } = props
  const filed = item.status === 'filed' && item.space_id && item.file_id ? { space: item.space_id, file: item.file_id } : null
  const working = item.status === 'reading' || item.status === 'routing'
  const icon = working ? (
    <CircleNotch size={20} className='t-spinner animate-spin text-[#0a7cff]' />
  ) : item.status === 'filed' ? (
    <span className='relative block'>
      <TypeTile name={item.name} />
      <CheckCircle size={16} weight='fill' className='absolute -right-1 -bottom-1 rounded-full bg-surface text-emerald-500' />
    </span>
  ) : item.status === 'failed' ? (
    <WarningCircle size={20} weight='fill' className='text-rose-500' />
  ) : (
    <Sparkle size={20} weight='fill' className='text-amber-500' />
  )
  return (
    <div className='flex gap-3 rounded-2xl border border-ink/[0.07] bg-surface/90 p-3.5'>
      <span className='mt-0.5 shrink-0'>{icon}</span>
      <div className='grid min-w-0 flex-1 gap-2'>
        <div className='flex items-start gap-2'>
          {filed ? (
            <button type='button' onClick={() => openFile(filed)} className='min-w-0 flex-1 truncate text-left text-[14px] font-medium text-neutral-900 hover:underline'>
              {item.name}
            </button>
          ) : (
            <p className='min-w-0 flex-1 truncate text-[14px] font-medium text-neutral-900'>{item.name}</p>
          )}
          {filed && (
            <Button size='sm' onClick={() => openFile(filed)}>
              {t('Open')}
            </Button>
          )}
          {!working && item.status !== 'filed' && (
            <button
              type='button'
              aria-label={t('Not needed')}
              className='t-press t-press--icon -m-1 rounded-full p-1 text-neutral-400 hover:bg-ink/[0.05] hover:text-neutral-700'
              onClick={() => void portalApi.dismiss(item.id).then(() => props.onChanged(null), (error: unknown) => toast.error(t(message(error))))}
            >
              <X size={14} />
            </button>
          )}
        </div>
        {working && <p className='text-[13px] text-neutral-500'>{item.status === 'reading' ? t('Reading the file…') : t('Finding where it belongs…')}</p>}
        {item.status === 'filed' && item.space_id && (
          <div className='flex flex-wrap items-center gap-2 text-[13px] text-neutral-600'>
            <span>{item.auto ? t('Ebox filed it in') : t('Filed in')}</span>
            <button
              type='button'
              onClick={() => (item.rule ? props.onRules() : props.onOpenSpace(item.space_id!))}
              className='t-press inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100'
            >
              {item.rule ? t('Company rules') : where(item.space_name ?? '', item.folder)}
              <ArrowUpRight size={12} />
            </button>
            {item.rule && <span className='text-amber-700'>{t('Confirm who follows it')}</span>}
            {!item.rule && item.suggestions[0] && <AboutTag about={item.suggestions[0].about} />}
          </div>
        )}
        {(item.status === 'pending' || item.status === 'failed') && (
          <>
            {item.status === 'failed' && item.error && <p className='text-[12px] text-rose-600'>{t(item.error)}</p>}
            <PendingCard item={item} places={props.places} onDone={props.onChanged} onDismiss={() => void portalApi.dismiss(item.id).then(() => props.onChanged(null))} />
          </>
        )}
      </div>
    </div>
  )
}

export function UploadInbox(props: { me: Me; onOpenSpace: (id: string) => void; onRules: () => void }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<IntakeItem[]>([])
  const [sending, setSending] = useState<Sending[]>([])
  const [places, setPlaces] = useState<Place[]>([])
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const team = props.me.workspace?.status === 1

  const load = useCallback(() => {
    portalApi.intake().then(setItems, () => undefined)
  }, [])
  useEffect(() => {
    if (!team) return
    load()
    portalApi.places().then(setPlaces, () => setPlaces([]))
  }, [team, load])
  // Follow files Ebox is still reading or routing.
  const busy = items.some((item) => item.status === 'reading' || item.status === 'routing')
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(load, 2500)
    return () => window.clearInterval(timer)
  }, [busy, load])

  const send = async (files: File[]) => {
    for (const file of files) {
      const key = crypto.randomUUID()
      setSending((list) => [...list, { key, name: file.name }])
      try {
        const attachment = await api.upload(file)
        const item = await portalApi.route(attachment.id)
        setItems((list) => [item, ...list])
      } catch (error) {
        toast.error(t('Could not upload {{name}}', { name: file.name }), { description: t(message(error)) })
      } finally {
        setSending((list) => list.filter((entry) => entry.key !== key))
      }
    }
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    void send([...event.dataTransfer.files])
  }

  // Space names in the reader's words, wherever a card, chip or picker says one.
  const tr = useTranslatedMap([...places.map((place) => place.name), ...items.flatMap((item) => [item.space_name ?? '', ...item.suggestions.map((suggestion) => suggestion.space_name)])])

  if (!team) return null
  const quiet = reduced()
  const named = places.map((place) => ({ ...place, name: tr(place.name) }))
  const pending = items.filter((item) => item.status === 'pending' || item.status === 'failed').length
  return (
    <section className='grid gap-3'>
      {/* Dropzone (transitions.dev): while a file is over it the border firms, the zone grows a hair and the icon lifts. */}
      <button
        type='button'
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex w-full flex-col items-center gap-2 rounded-3xl border-2 border-dashed px-6 py-8 text-center transition-[border-color,background-color,scale] duration-(--duration-quick) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] ${
          over ? `border-[#0a7cff] bg-[#0a7cff]/[0.07] ${quiet ? '' : 'scale-[1.01]'}` : 'border-ink/[0.12] bg-surface/70 hover:border-ink/[0.2] hover:bg-surface'
        }`}
      >
        <span
          className={`grid size-12 place-items-center rounded-2xl bg-[#0a7cff]/10 text-[#0a7cff] transition-[translate] duration-(--duration-quick) ease-out ${over && !quiet ? '-translate-y-[3px]' : ''}`}
        >
          <CloudArrowUp size={28} weight='duotone' />
        </span>
        <span className='text-[16px] font-semibold text-neutral-900'>{t('Drop any files here')}</span>
        <span className='max-w-md text-[13px] text-neutral-500'>{t('Contracts, CVs, invoices, policies, photos… Ebox reads each one and puts it where it belongs.')}</span>
      </button>
      <input
        ref={input}
        type='file'
        multiple
        hidden
        onChange={(event) => {
          void send([...(event.target.files ?? [])])
          event.target.value = ''
        }}
      />
      {pending > 0 && <p className='px-1 text-[13px] font-medium text-amber-700'>{t('{{count}} files need your choice', { count: pending })}</p>}
      <ul className='grid gap-2'>
        <AnimatePresence initial={false}>
          {sending.map((entry) => (
            <TrackerRow key={entry.key} className='flex items-center gap-3 rounded-2xl border border-ink/[0.07] bg-surface/90 p-3.5 text-[14px] text-neutral-700'>
              <CircleNotch size={20} className='t-spinner animate-spin text-[#0a7cff]' />
              <span className='min-w-0 flex-1 truncate'>{entry.name}</span>
              <span className='text-[12px] text-neutral-500'>{t('Uploading…')}</span>
            </TrackerRow>
          ))}
          {items.slice(0, 12).map((item) => (
            <TrackerRow key={item.id}>
              <ItemCard
                item={{
                  ...item,
                  space_name: item.space_name && tr(item.space_name),
                  suggestions: item.suggestions.map((suggestion) => ({ ...suggestion, space_name: tr(suggestion.space_name) })),
                }}
                places={named}
                onOpenSpace={props.onOpenSpace}
                onRules={props.onRules}
                onChanged={(next) => setItems((list) => (next ? list.map((entry) => (entry.id === item.id ? next : entry)) : list.filter((entry) => entry.id !== item.id)))}
              />
            </TrackerRow>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  )
}
