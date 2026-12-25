import { ArrowRight, BookmarkSimple, Camera, CircleNotch, ImageSquare, Trash } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { api, LANGUAGE_NAMES } from '../api'
import type { Language } from '../api'
import { imageTemplateApi } from '../api-office'
import type { ImageTemplate } from '../api-office'
import { interfaceLanguage } from '../translation'
import { Button } from './button'
import { Segmented } from './controls'
import { toast } from './liquid-glass/glass-toast'
import { Sheet } from './sheet'
import { TranslatedText } from './translatable'

/**
 * Pictures people make again and again, as cards with a sample: pick one, say
 * what is different this time, and Ebox makes it. Recipes someone saved from
 * a picture they liked sit beside the built-in ones.
 */

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Kind = 'hiring' | 'id-photo' | 'greeting' | 'event' | 'social'
type BuiltIn = { kind: Kind; name: string; ask?: string; example?: string; more?: string; moreExample?: string; request: string }

const BUILT_IN: BuiltIn[] = [
  {
    kind: 'hiring',
    name: 'Hiring poster',
    ask: 'Which job, and how many people?',
    example: '5 sewing workers, Hai Phong plant',
    more: 'What should people know?',
    moreExample: 'Pay from 9 million, shuttle bus, call 0912…',
    request: 'Make a portrait hiring poster with our company name and logo. Job: {{what}}. {{more}} Words on the picture in {{language}}. Make three finished options at once; ask nothing first.',
  },
  { kind: 'id-photo', name: 'ID photo', request: 'Make a {{size}} cm ID photo with a {{background}} background from the attached portrait. Do not change the face.' },
  {
    kind: 'greeting',
    name: 'Holiday greeting',
    ask: 'Which holiday?',
    example: 'Lunar New Year 2027',
    more: 'Who is it from, and to whom?',
    moreExample: 'From the board to all staff',
    request: 'Make a portrait greeting picture with our company name and logo. Holiday: {{what}}. {{more}} Words on the picture in {{language}}. Make three finished options at once; ask nothing first.',
  },
  {
    kind: 'event',
    name: 'Event notice',
    ask: 'What is happening?',
    example: 'Year-end party for all staff',
    more: 'When and where?',
    moreExample: 'Friday 18:00, canteen',
    request: 'Make a portrait event notice with our logo. Event: {{what}}. {{more}} Words on the picture in {{language}}. Make three finished options at once; ask nothing first.',
  },
  {
    kind: 'social',
    name: 'Social post picture',
    ask: 'What is the post about?',
    example: 'Our new workshop opened',
    request: 'Make a square picture for a social post with our logo. About: {{what}}. {{more}} Words on the picture in {{language}}. Make three finished options at once; ask nothing first.',
  },
]
const SIZES = ['3x4', '4x6', '3.5x4.5', '5x5'] as const
const WORDS: Language[] = ['vi', 'zh', 'en']
const field = 'w-full rounded-2xl border border-ink/[0.1] bg-surface px-3.5 py-2.5 text-[16px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-[#0a7cff] md:text-[15px]'

type Start = (text: string, attachments: string[]) => Promise<boolean>

export function PictureTemplates(props: { onStart: Start }) {
  const { t } = useTranslation()
  const [saved, setSaved] = useState<ImageTemplate[]>([])
  const [open, setOpen] = useState<BuiltIn | ImageTemplate | null>(null)
  useEffect(() => {
    imageTemplateApi.list().then(setSaved, () => undefined)
  }, [])
  const card = 't-press group grid w-36 shrink-0 snap-start content-start gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a7cff] md:w-40'
  const frame = 'block aspect-[4/5] w-full overflow-hidden rounded-[18px] border border-ink/[0.06] bg-ink/[0.04]'
  const picture = 'size-full object-cover object-top transition-transform duration-(--motion-reveal) ease-out motion-reduce:transition-none [@media(hover:hover)]:group-hover:scale-[1.03]'
  return (
    <section>
      <h2 className='mb-3 text-[15px] font-semibold text-neutral-900'>{t('Start from a template')}</h2>
      <ul className='-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:-mx-1 md:scroll-px-1 md:px-1'>
        {BUILT_IN.map((item) => (
          <li key={item.kind}>
            <button type='button' className={card} onClick={() => setOpen(item)}>
              <span className={frame}>
                <img src={`/ebox/pictures/${item.kind}.webp`} alt='' loading='lazy' className={picture} />
              </span>
              <span className='truncate px-0.5 text-[13px] font-medium text-neutral-900'>{t(item.name)}</span>
            </button>
          </li>
        ))}
        {saved.map((item) => (
          <li key={item.id}>
            <button type='button' className={card} onClick={() => setOpen(item)}>
              <span className={`${frame} relative`}>
                {item.preview ? <img src={imageTemplateApi.previewUrl(item.id)} alt='' loading='lazy' className={picture} /> : <ImageSquare size={28} className='absolute inset-0 m-auto text-neutral-400' />}
                <BookmarkSimple size={22} weight='fill' className='absolute top-2 right-2 rounded-full bg-surface/90 p-1 text-[#0a7cff]' />
              </span>
              <span className='grid px-0.5'>
                <span className='truncate text-[13px] font-medium text-neutral-900'>
                  <TranslatedText text={item.name} />
                </span>
                <span className='truncate text-[11px] text-neutral-500'>{item.scope === 'team' ? t('Team · {{name}}', { name: item.by_name }) : t('Only me')}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <TemplateSheet
          item={open}
          onStart={props.onStart}
          onClose={() => setOpen(null)}
          onRemoved={(id) => {
            setSaved((list) => list.filter((item) => item.id !== id))
            setOpen(null)
          }}
        />
      )}
    </section>
  )
}

function TemplateSheet(props: { item: BuiltIn | ImageTemplate; onStart: Start; onClose: () => void; onRemoved: (id: string) => void }) {
  const { t } = useTranslation()
  const { item } = props
  const own = 'id' in item ? item : null
  const builtIn = 'kind' in item ? item : null
  const portrait = builtIn?.kind === 'id-photo'
  const [what, setWhat] = useState('')
  const [more, setMore] = useState('')
  // A hiring poster speaks to Vietnamese workers, whoever makes it.
  const [language, setLanguage] = useState<Language>(() => (builtIn?.kind !== 'hiring' && WORDS.includes(interfaceLanguage()) ? interfaceLanguage() : 'vi'))
  const [size, setSize] = useState<(typeof SIZES)[number]>('3x4')
  const [background, setBackground] = useState<'white' | 'blue'>('white')
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo])
  const ready = !busy && (portrait ? photo !== null : own ? true : what.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      const attachments = photo ? [(await api.upload(photo.file)).id] : []
      const text = own
        ? [t('Make a picture from my template “{{name}}”.', { name: own.name }), what.trim() && t('This time: {{what}}', { what: what.trim() }), t('Make one finished picture now; ask nothing first.'), own.prompt].filter(Boolean).join('\n\n')
        : t(builtIn!.request, { what: what.trim(), more: more.trim() && `${more.trim().replace(/[.。]$/, '')}.`, language: LANGUAGE_NAMES[language], size, background: background === 'blue' ? t('blue') : t('white') }).replace(/ {2,}/g, ' ')
      // Once it started, the page has moved on to the conversation.
      if (await props.onStart(text, attachments)) return
    } catch (error) {
      toast.error(t('Could not start'), { description: t(message(error)) })
    }
    setBusy(false)
  }
  const remove = async () => {
    if (!own) return
    try {
      await imageTemplateApi.remove(own.id)
      props.onRemoved(own.id)
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  const name = own ? own.name : t(builtIn!.name)
  const sample = own ? (own.preview ? imageTemplateApi.previewUrl(own.id) : null) : `/ebox/pictures/${builtIn!.kind}.webp`

  return (
    <Sheet label={name} onClose={props.onClose}>
      <form className='grid gap-5 px-5 pb-6' onSubmit={(event) => void submit(event)}>
        <div className='flex items-end gap-4 pr-8'>
          {sample && <img src={sample} alt='' className='w-28 rounded-2xl border border-ink/[0.06]' />}
          <h2 className='min-w-0 pb-1 text-[22px] leading-tight font-semibold tracking-[-0.02em] text-neutral-950'>{own ? <TranslatedText text={name} /> : name}</h2>
        </div>
        {portrait ? (
          <>
            <input ref={picker} type='file' accept='image/*' className='sr-only' aria-label={t('Portrait')} tabIndex={-1} onChange={(event) => event.target.files?.[0] && setPhoto({ file: event.target.files[0], url: URL.createObjectURL(event.target.files[0]) })} />
            <button
              type='button'
              onClick={() => picker.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                const file = [...event.dataTransfer.files].find((dropped) => dropped.type.startsWith('image/'))
                if (file) setPhoto({ file, url: URL.createObjectURL(file) })
              }}
              className='t-press grid min-h-40 place-items-center overflow-hidden rounded-[20px] border-2 border-dashed border-ink/[0.12] bg-ink/[0.02] p-3 hover:border-[#0a7cff]/50'
            >
              {photo ? (
                <img src={photo.url} alt={t('Portrait')} className='max-h-52 rounded-xl' />
              ) : (
                <span className='grid justify-items-center gap-1.5 text-center'>
                  <Camera size={26} weight='duotone' className='text-[#0a7cff]' />
                  <span className='text-[14px] font-medium text-neutral-900'>{t('Add a photo')}</span>
                  <span className='text-[12px] text-neutral-500'>{t('Facing the camera, both ears in sight')}</span>
                </span>
              )}
            </button>
            <Segmented label={t('Size in cm')} value={size} onChange={setSize} options={SIZES.map((value) => ({ value, label: value.replace('x', ' × ') }))} className='w-full' />
            <div className='flex items-center gap-3' role='radiogroup' aria-label={t('Background')}>
              <span className='flex-1 text-[13px] text-neutral-600'>{t('Background')}</span>
              {(['white', 'blue'] as const).map((color) => (
                <button
                  key={color}
                  type='button'
                  role='radio'
                  aria-checked={background === color}
                  aria-label={color === 'blue' ? t('blue') : t('white')}
                  onClick={() => setBackground(color)}
                  className={`t-press size-9 rounded-full border border-black/15 ring-offset-2 ring-offset-surface aria-checked:ring-2 aria-checked:ring-[#0a7cff] ${color === 'blue' ? 'bg-[#4a90d9]' : 'bg-white'}`}
                />
              ))}
            </div>
            <p className='text-[12px] text-neutral-500'>{t('Only the background, the crop, and the light change. The face stays as it is.')}</p>
          </>
        ) : (
          <>
            <label className='grid gap-1.5'>
              <span className='text-[13px] font-medium text-neutral-700'>{own ? t('What is different this time?') : t(builtIn!.ask!)}</span>
              <input autoFocus value={what} maxLength={300} onChange={(event) => setWhat(event.target.value)} placeholder={own ? t('Leave empty to make it again') : t(builtIn!.example!)} className={field} />
            </label>
            {builtIn?.more && (
              <label className='grid gap-1.5'>
                <span className='text-[13px] font-medium text-neutral-700'>{t(builtIn.more)}</span>
                <input value={more} maxLength={300} onChange={(event) => setMore(event.target.value)} placeholder={t(builtIn.moreExample!)} className={field} />
              </label>
            )}
            {builtIn && (
              <div className='grid gap-1.5'>
                <span className='text-[13px] font-medium text-neutral-700'>{t('Words on the picture')}</span>
                <Segmented label={t('Words on the picture')} value={language} onChange={setLanguage} options={WORDS.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))} className='w-full' />
              </div>
            )}
          </>
        )}
        <div className='flex gap-2'>
          {own?.can_delete && (
            <Button aria-label={t('Delete template')} onClick={() => void remove()}>
              <Trash size={16} />
            </Button>
          )}
          <Button type='submit' variant='primary' disabled={!ready} className='flex-1 gap-1.5'>
            {busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : null}
            {t('Make it')}
            {!busy && <ArrowRight size={15} weight='bold' />}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

/** Keeps the words behind a picture someone liked, for themselves or the team. */
export function SaveTemplate(props: { threadId: string; assetId: number; prompt: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'me' | 'team'>('me')
  const [busy, setBusy] = useState(false)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      await imageTemplateApi.save({ name: name.trim(), prompt: props.prompt, scope, thread_id: props.threadId, asset_id: props.assetId })
      setSaved(true)
      setOpen(false)
      toast.success(t('Saved as a template'), { description: t('Find it on the picture desk.') })
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type='button' disabled={saved} onClick={() => setOpen(true)} className='t-press inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium text-neutral-600 hover:bg-ink/[0.05] hover:text-neutral-900'>
        <BookmarkSimple size={14} weight={saved ? 'fill' : 'regular'} className={saved ? 'text-[#0a7cff]' : ''} />
        {saved ? t('Saved as a template') : t('Save as template')}
      </button>
      {open && (
        <Sheet label={t('Save as template')} onClose={() => setOpen(false)}>
          <form className='grid gap-5 px-5 pb-6' onSubmit={(event) => void save(event)}>
            <h2 className='pr-8 text-[22px] font-semibold tracking-[-0.02em] text-neutral-950'>{t('Save as template')}</h2>
            <input autoFocus value={name} maxLength={60} aria-label={t('Template name')} placeholder={t('Name it, such as Monthly hiring poster')} onChange={(event) => setName(event.target.value)} className={field} />
            <Segmented label={t('Who can use it')} value={scope} onChange={setScope} options={[{ value: 'me', label: t('Only me') }, { value: 'team', label: t('Whole team') }]} className='w-full' />
            <Button type='submit' variant='primary' disabled={busy || !name.trim()}>
              {t('Save')}
            </Button>
          </form>
        </Sheet>
      )}
    </>
  )
}
