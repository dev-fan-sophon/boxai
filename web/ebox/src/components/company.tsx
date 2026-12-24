import {
  ArrowRight,
  Buildings,
  Check,
  CircleNotch,
  Factory,
  FileText,
  Globe,
  ImageSquare,
  LinkSimple,
  LockSimple,
  MapPin,
  Microphone,
  PencilSimple,
  Plus,
  Trash,
  UploadSimple,
  UsersThree,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../api'
import type { Me, Problem } from '../api'
import { companyApi } from '../api-company'
import type { Company, CompanyFact, CompanyField, CompanyQuestion, CompanyRead, CompanyValue, Site } from '../api-company'
import { formatAmount } from '../format'
import { DISTANCE, MOTION, ease, reduced } from '../motion'
import { Button } from './button'
import { Segmented, Toggle } from './controls'
import { DictationBar, DictationTip, DictationWords, useDictation } from './dictation'
import { toast } from './liquid-glass/glass-toast'
import { problemCopy } from './problem'
import { Sheet } from './sheet'
import { useTranslated } from '../translation'
import { TranslatedText } from './translatable'

/**
 * What every piece of work in the team starts from: who the company is. An
 * admin gives the website, a deck, or the logo; Ebox reads them, shows each
 * value with its source to confirm, and asks for what it could not find, one
 * question at a time.
 */

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const NAMES: Record<CompanyField, string> = {
  logo: 'Logo',
  name_zh: 'Chinese name',
  name_vi: 'Vietnamese name',
  name_en: 'English name',
  industry: 'Industry',
  business: 'Main business',
  sites: 'Offices and plants',
  upstream: 'Suppliers',
  downstream: 'Customers',
  products: 'Brands and products',
  colors: 'Brand colours',
  ranking: 'Industry ranking',
  revenue: 'Revenue',
  website: 'Website',
}
const QUESTIONS: Partial<Record<CompanyField, { ask: string; example: string }>> = {
  name_zh: { ask: 'What is the company called in Chinese?', example: 'The full registered name' },
  name_vi: { ask: 'What is the company called in Vietnamese?', example: 'The full registered name' },
  name_en: { ask: 'What is the company called in English?', example: 'The full registered name' },
  industry: { ask: 'Which industry are you in?', example: 'Electronics manufacturing' },
  business: { ask: 'What do you make or sell?', example: 'Circuit boards for car makers' },
  sites: { ask: 'Where do you work, and how many people are at each place?', example: 'Headquarters in Shenzhen, 800 people; plant in Hai Phong, 1,200' },
  upstream: { ask: 'Who do you buy from?', example: 'Copper and resin suppliers' },
  downstream: { ask: 'Who are your customers?', example: 'Car and appliance makers' },
}
const PROBLEMS: Problem[] = ['team_balance', 'member_limit', 'team_off', 'balance', 'busy', 'failed']

type Act = (work: () => Promise<Company>) => Promise<boolean>

export function CompanyPage(props: { me: Me; /** Right after naming the team: what comes next is one tap away. */ first: boolean; onHome: () => void }) {
  const { t, i18n } = useTranslation()
  const [company, setCompany] = useState<Company | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [editing, setEditing] = useState<CompanyField | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => {
    companyApi.get().then(
      (next) => {
        setCompany(next)
        setFailed(null)
      },
      (error: unknown) => setFailed(message(error))
    )
  }, [])
  useEffect(load, [load])
  const reading = company?.reads.some((read) => read.status === 'reading') ?? false
  // The ranking is looked up after a read ends and arrives a little later.
  const recent = company?.reads.some((read) => read.status === 'done' && Date.now() - read.created_at < 3 * 60_000) ?? false
  useEffect(() => {
    if (!reading && !recent) return
    const timer = setInterval(load, reading ? 2000 : 8000)
    return () => clearInterval(timer)
  }, [reading, recent, load])

  const act: Act = async (work) => {
    try {
      setCompany(await work())
      return true
    } catch (error) {
      toast.error(t(message(error)))
      return false
    }
  }

  if (!company) {
    return (
      <div className='mx-auto w-full max-w-3xl px-4 pt-4 md:px-6' aria-busy={!failed}>
        {failed ? <p className='text-[13px] text-rose-600'>{t(failed)}</p> : <div className='h-64 animate-pulse rounded-[24px] bg-ink/[0.04]' />}
      </div>
    )
  }

  const waiting = company.facts.filter((fact) => fact.state === 'proposed')
  const shown = (field: CompanyField) => company.facts.find((fact) => fact.field === field && fact.state === 'proposed') ?? company.facts.find((fact) => fact.field === field && fact.state === 'confirmed')
  const known = company.facts.some((fact) => fact.state === 'confirmed' || fact.state === 'proposed')
  const card = (field: CompanyField, children: (fact: CompanyFact) => ReactNode, className = '') => (
    <Fact key={field} field={field} company={company} act={act} onEdit={() => setEditing(field)} className={className}>
      {children}
    </Fact>
  )
  const words = (fact: CompanyFact) => <TranslatedText text={String(fact.value)} />
  const question = !reading && known ? company.questions[0] : undefined
  const logo = shown('logo')
  // Each reader sees the company under the name in their language, when there is one.
  const own = i18n.language === 'zh' ? 'name_zh' : i18n.language === 'vi' ? 'name_vi' : 'name_en'
  const title = ([own, 'name_vi', 'name_en', 'name_zh'] as const).map((field) => shown(field)?.value as string | undefined)

  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-2 pb-[max(env(safe-area-inset-bottom),6rem)] md:px-6'>
        <header className='box-reveal flex items-center gap-4'>
          <button
            type='button'
            disabled={!company.can_edit}
            aria-label={t('Logo')}
            onClick={() => setEditing('logo')}
            className='t-press grid size-16 shrink-0 place-items-center overflow-hidden rounded-[20px] border border-ink/[0.08] bg-white text-[#0a7cff] shadow-[0_6px_18px_-8px_rgba(0,0,0,0.25)]'
          >
            {logo ? <img src={companyApi.logoUrl(logo.updated_at, logo.state === 'proposed')} alt='' className='size-full object-contain p-2' /> : <Buildings size={28} weight='duotone' />}
          </button>
          <div className='min-w-0 flex-1'>
            <h1 className='truncate text-[24px] font-semibold tracking-[-0.02em] text-neutral-950'>{title.find(Boolean) ?? t('Company profile')}</h1>
            <p className='truncate text-[13px] text-neutral-500'>{t('Posters, job descriptions, and answers start from here.')}</p>
          </div>
          {company.can_edit && known && (
            <Button size='sm' className='gap-1.5' onClick={() => setAdding(!adding)} aria-expanded={adding}>
              <Plus size={14} weight='bold' className={`transition-[rotate] duration-(--motion-swap-icon) ${adding ? 'rotate-45' : ''}`} />
              <span className='max-sm:sr-only'>{t('Add material')}</span>
            </Button>
          )}
        </header>

        {company.can_edit && (!known || adding) && <Give act={act} compact={known} />}
        {company.can_edit && <Reads reads={company.reads} />}
        <AnimatePresence mode='wait' initial={false}>
          {question && (
            <Ask
              key={`${question.field}-${question.site ?? ''}`}
              question={question}
              left={company.questions.length}
              dictation={props.me.voice.dictation}
              act={act}
              onLogo={() => setEditing('logo')}
            />
          )}
        </AnimatePresence>

        {known ? (
          <div className='grid grid-cols-1 gap-3 sm:grid-cols-6'>
            {(['name_zh', 'name_vi', 'name_en'] as const).map((field) => card(field, (fact) => <span className='font-semibold'>{String(fact.value)}</span>, 'sm:col-span-2'))}
            {card('industry', words, 'sm:col-span-2')}
            {card('business', words, 'sm:col-span-4')}
            <Chain company={company} act={act} onEdit={setEditing} name={title.find(Boolean)} />
            {card('sites', (fact) => <Sites sites={fact.value as Site[]} />, 'sm:col-span-6')}
            {card(
              'products',
              (fact) => (
                <span className='flex flex-wrap gap-1.5'>
                  {(fact.value as string[]).map((name) => (
                    <span key={name} className='rounded-full bg-ink/[0.05] px-2.5 py-1 text-[13px]'>
                      {name}
                    </span>
                  ))}
                </span>
              ),
              'sm:col-span-4'
            )}
            {card(
              'colors',
              (fact) => (
                <span className='flex gap-2'>
                  {(fact.value as string[]).map((color) => (
                    <span key={color} title={color} className='size-9 rounded-full border border-black/10' style={{ background: color }} />
                  ))}
                </span>
              ),
              'sm:col-span-2'
            )}
            {card('ranking', words, 'sm:col-span-3')}
            {card('revenue', words, 'sm:col-span-3')}
            {card(
              'website',
              (fact) => (
                <a href={/^https?:/i.test(String(fact.value)) ? String(fact.value) : `https://${String(fact.value)}`} target='_blank' rel='noopener noreferrer' className='break-all text-[#0a7cff] hover:underline'>
                  {String(fact.value).replace(/^https?:\/\/(www\.)?|\/$/g, '')}
                </a>
              ),
              'sm:col-span-6'
            )}
          </div>
        ) : (
          !company.can_edit && <p className='rounded-[20px] bg-ink/[0.03] px-6 py-10 text-center text-[14px] text-neutral-500'>{t('Your admins have not filled this in yet.')}</p>
        )}

        {props.first && (
          <div className='flex justify-center'>
            <Button onClick={props.onHome} className='gap-1.5 !rounded-full'>
              {waiting.length > 0 || known ? t('Continue to Ebox') : t('Do this later')}
              <ArrowRight size={14} weight='bold' />
            </Button>
          </div>
        )}
      </div>

      <AnimatePresence>
        {waiting.length > 0 && company.can_edit && (
          <motion.div
            initial={reduced() ? { opacity: 0 } : { opacity: 0, y: DISTANCE.medium }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={ease(MOTION.reveal)}
            className='pointer-events-none sticky bottom-0 flex justify-center px-4 pb-[max(env(safe-area-inset-bottom),1rem)]'
          >
            <div className='pointer-events-auto flex items-center gap-3 rounded-full border border-ink/[0.08] bg-surface py-1.5 pr-1.5 pl-4 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.3)]'>
              <span className='text-[13px] text-neutral-700 tabular-nums'>{t('{{count}} found, waiting for you', { count: waiting.length })}</span>
              <Button size='sm' variant='primary' className='gap-1.5 !rounded-full' onClick={() => void act(() => companyApi.decide([], true))}>
                <Check size={14} weight='bold' />
                {t('All correct')}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {editing && <Edit key={editing} field={editing} company={company} act={act} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Where an admin gives the website, a deck, or the logo. */
function Give(props: { act: Act; compact: boolean }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const read = async (event: FormEvent) => {
    event.preventDefault()
    if (!url.trim() || busy) return
    setBusy(true)
    if (await props.act(() => companyApi.read({ url: url.trim() }))) setUrl('')
    setBusy(false)
  }
  const take = async (files: File[]) => {
    setBusy(true)
    for (const file of files.slice(0, 10)) await props.act(async () => companyApi.read({ attachment_id: (await api.upload(file)).id }))
    setBusy(false)
  }
  return (
    <section
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        if (event.dataTransfer.files.length > 0) void take([...event.dataTransfer.files])
      }}
      className={`settings-expand grid justify-items-center gap-5 rounded-[24px] border-2 border-dashed px-5 text-center transition-colors ${props.compact ? 'py-6' : 'py-10'} ${over ? 'border-[#0a7cff] bg-[#0a7cff]/[0.05]' : 'border-ink/[0.1]'}`}
    >
      {!props.compact && <h2 className='text-[24px] leading-snug font-semibold tracking-[-0.02em] text-balance text-neutral-950'>{t('Let Ebox get to know your company')}</h2>}
      <form onSubmit={(event) => void read(event)} className='flex w-full max-w-md items-center gap-1.5 rounded-full border border-ink/[0.1] bg-surface p-1.5 focus-within:border-[#0a7cff]'>
        <Globe size={18} className='ml-2.5 shrink-0 text-neutral-400' />
        <input
          value={url}
          inputMode='url'
          autoCapitalize='none'
          aria-label={t('Company website')}
          placeholder={t('Company website')}
          onChange={(event) => setUrl(event.target.value)}
          className='h-9 min-w-0 flex-1 bg-transparent px-1.5 text-[16px] text-neutral-900 outline-none placeholder:text-neutral-400'
        />
        <button type='submit' aria-label={t('Read the website')} disabled={busy || !url.trim()} className='t-press t-press--icon grid size-9 shrink-0 place-items-center rounded-full bg-[#0a7cff] text-white disabled:opacity-40'>
          {busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : <ArrowRight size={16} weight='bold' />}
        </button>
      </form>
      <input ref={picker} type='file' multiple className='sr-only' tabIndex={-1} aria-label={t('Company material')} onChange={(event) => event.target.files && void take([...event.target.files])} />
      <div className='flex flex-wrap justify-center gap-2'>
        {[
          { icon: FileText, label: t('Introduction deck') },
          { icon: ImageSquare, label: t('Logo') },
          { icon: UploadSimple, label: t('Any other file') },
        ].map((item) => (
          <Button key={item.label} disabled={busy} className='gap-1.5 !rounded-full' onClick={() => picker.current?.click()}>
            <item.icon size={16} className='text-neutral-500' />
            {item.label}
          </Button>
        ))}
      </div>
    </section>
  )
}

/** What was read and what is being read; the last few only. */
function Reads(props: { reads: CompanyRead[] }) {
  const { t } = useTranslation()
  const recent = props.reads.filter((read) => read.status === 'reading' || Date.now() - read.created_at < 24 * 60 * 60_000).slice(0, 4)
  if (recent.length === 0) return null
  const trouble = (read: CompanyRead) => (PROBLEMS.includes(read.error as Problem) ? problemCopy(t, read.error as Problem, true).title : t('Nothing readable there. Try another page or file.'))
  return (
    <ul className='flex flex-wrap gap-2' aria-live='polite'>
      {recent.map((read) => (
        <li key={read.id} className={`flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-[12px] ${read.status === 'failed' ? 'bg-rose-50 text-rose-700' : 'bg-ink/[0.04] text-neutral-600'}`}>
          {read.status === 'reading' ? <CircleNotch size={13} className='t-spinner shrink-0 animate-spin text-[#0a7cff]' /> : read.status === 'done' ? <Check size={13} weight='bold' className='shrink-0 text-emerald-600' /> : <WarningCircle size={13} weight='fill' className='shrink-0' />}
          <span className={`truncate ${read.status === 'reading' ? 't-shimmer' : ''}`}>
            {read.name} · {read.status === 'reading' ? t('Reading…') : read.status === 'done' ? t('{{count}} found', { count: read.found }) : trouble(read)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** One thing Ebox could not find, asked like a person would; typed, spoken, or passed over. */
function Ask(props: { question: CompanyQuestion; left: number; dictation: boolean; act: Act; onLogo: () => void }) {
  const { t } = useTranslation()
  const { question } = props
  const site = useTranslated(question.site ?? '').text
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const dictation = useDictation(undefined, (said) => setText((current) => `${current.trim()} ${said}`.trim()))
  const speaking = dictation.phase !== 'off'
  const copy = QUESTIONS[question.field]
  const quiet = reduced()
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    if (await props.act(() => companyApi.answer(question, text.trim()))) setText('')
    setBusy(false)
  }
  return (
    <motion.section
      initial={quiet ? { opacity: 0 } : { opacity: 0, x: DISTANCE.medium }}
      animate={{ opacity: 1, x: 0 }}
      exit={quiet ? { opacity: 0 } : { opacity: 0, x: -DISTANCE.medium }}
      transition={ease(MOTION.slide, quiet)}
      className='grid gap-3 rounded-[24px] bg-[#0a7cff]/[0.06] p-4 md:p-5'
    >
      <div className='flex items-start gap-3'>
        <h2 className='min-w-0 flex-1 text-[18px] leading-snug font-semibold tracking-[-0.01em] text-neutral-950'>
          {question.site ? t('How many people work at {{site}}?', { site }) : question.field === 'logo' ? t('Do you have the company logo?') : t(copy?.ask ?? NAMES[question.field])}
        </h2>
        <span className='shrink-0 rounded-full bg-surface px-2.5 py-1 text-[12px] text-neutral-500 tabular-nums'>{t('{{count}} left', { count: props.left })}</span>
      </div>
      <DictationTip dictation={dictation} />
      {question.field === 'logo' ? (
        <div className='flex gap-2'>
          <Button variant='primary' className='gap-1.5' onClick={props.onLogo}>
            <ImageSquare size={16} />
            {t('Add the logo')}
          </Button>
          <Button onClick={() => void props.act(() => companyApi.skip('logo'))}>{t('Skip')}</Button>
        </div>
      ) : speaking ? (
        <div className='rounded-[20px] bg-surface p-1.5'>
          <DictationWords dictation={dictation} before={text} />
          <DictationBar dictation={dictation} />
        </div>
      ) : (
        <form onSubmit={(event) => void send(event)} className='flex items-center gap-1 rounded-full border border-ink/[0.08] bg-surface p-1.5 focus-within:border-[#0a7cff]'>
          <input
            value={text}
            disabled={busy}
            inputMode={question.site ? 'numeric' : undefined}
            aria-label={t('Your answer')}
            placeholder={question.site ? '120' : copy ? t(copy.example) : ''}
            onChange={(event) => setText(event.target.value)}
            className='h-9 min-w-0 flex-1 bg-transparent px-3 text-[16px] text-neutral-900 outline-none placeholder:text-neutral-400'
          />
          {props.dictation && (
            <button type='button' aria-label={t('Speak instead of typing')} onClick={dictation.start} className='t-press t-press--icon grid size-9 shrink-0 place-items-center rounded-full text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-900'>
              <Microphone size={18} />
            </button>
          )}
          {/* A site's headcount cannot be passed over alone; it can stay empty. */}
          {!question.site && !text.trim() && (
            <button type='button' disabled={busy} onClick={() => void props.act(() => companyApi.skip(question.field))} className='t-press h-9 shrink-0 rounded-full px-3 text-[13px] text-neutral-600 hover:bg-ink/[0.05]'>
              {t('Skip')}
            </button>
          )}
          <button type='submit' aria-label={t('Answer')} disabled={busy || !text.trim()} className='t-press t-press--icon grid size-9 shrink-0 place-items-center rounded-full bg-[#0a7cff] text-white disabled:opacity-40'>
            {busy ? <CircleNotch size={16} className='t-spinner animate-spin' /> : <ArrowRight size={16} weight='bold' />}
          </button>
        </form>
      )}
    </motion.section>
  )
}

/** One value: what it is, where it came from, and, while it waits, yes or no. */
function Fact(props: { field: CompanyField; company: Company; act: Act; onEdit: () => void; children: (fact: CompanyFact) => ReactNode; className?: string }) {
  const { t } = useTranslation()
  const { company, field } = props
  const of = (state: CompanyFact['state']) => company.facts.find((fact) => fact.field === field && fact.state === state)
  const waiting = of('proposed')
  const confirmed = of('confirmed')
  const fact = waiting ?? confirmed
  const missing = of('missing')
  if (!fact && !company.can_edit) return null
  return (
    <section
      className={`group flex min-w-0 flex-col gap-1.5 rounded-[20px] border p-4 transition-[background-color,border-color] duration-(--motion-swap) ${waiting ? 'border-[#0a7cff]/30 bg-[#0a7cff]/[0.04]' : fact ? 'border-ink/[0.07] bg-surface/85' : 'border-dashed border-ink/[0.12]'} ${props.className ?? ''}`}
    >
      <header className='flex min-h-7 items-center gap-1.5 text-[12px] text-neutral-500'>
        <span className='truncate'>{t(NAMES[field])}</span>
        {fact?.admins_only && (
          <span title={t('Only admins see this')} aria-label={t('Only admins see this')} role='img'>
            <LockSimple size={12} weight='fill' />
          </span>
        )}
        <span className='flex-1' />
        {company.can_edit && (
          <button
            type='button'
            aria-label={t('Edit {{field}}', { field: t(NAMES[field]) })}
            onClick={props.onEdit}
            className={`t-press t-press--icon grid size-7 place-items-center rounded-full text-neutral-400 hover:bg-ink/[0.06] hover:text-neutral-900 ${fact ? '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100' : ''}`}
          >
            {fact ? <PencilSimple size={14} /> : <Plus size={14} />}
          </button>
        )}
      </header>
      {fact ? <div className='min-w-0 text-[15px] leading-relaxed [overflow-wrap:anywhere] text-neutral-900'>{props.children(fact)}</div> : <p className='text-[14px] text-neutral-400'>{missing ? t('No public source found') : t('Not filled in')}</p>}
      {fact && (waiting || fact.source_url) && (
        <footer className='mt-auto flex items-center gap-2 pt-1.5'>
          <span className='flex min-w-0 flex-1 items-center gap-1 text-[12px] text-neutral-500'>
            {fact.source_url ? <LinkSimple size={12} className='shrink-0' /> : fact.source ? <FileText size={12} className='shrink-0' /> : null}
            {fact.source_url ? (
              <a href={fact.source_url} target='_blank' rel='noopener noreferrer' className='truncate hover:text-[#0a7cff] hover:underline'>
                {fact.source}
              </a>
            ) : (
              <span className='truncate'>{fact.source || t('From your answer')}</span>
            )}
          </span>
          {waiting && company.can_edit && (
            <>
              <button type='button' aria-label={t('Not right')} title={t('Not right')} onClick={() => void props.act(() => companyApi.decide([field], false))} className='t-press t-press--icon grid size-8 place-items-center rounded-full bg-ink/[0.05] text-neutral-600 hover:bg-ink/[0.09]'>
                <X size={14} weight='bold' />
              </button>
              <button type='button' aria-label={t('Correct')} title={t('Correct')} onClick={() => void props.act(() => companyApi.decide([field], true))} className='t-press t-press--icon grid size-8 place-items-center rounded-full bg-[#0a7cff]/12 text-[#0a7cff] hover:bg-[#0a7cff]/20'>
                <Check size={14} weight='bold' />
              </button>
            </>
          )}
        </footer>
      )}
    </section>
  )
}

/** Suppliers, the company, and customers, as the line goods take. */
function Chain(props: { company: Company; act: Act; onEdit: (field: CompanyField) => void; name?: string }) {
  const { t } = useTranslation()
  const has = (field: CompanyField) => props.company.can_edit || props.company.facts.some((fact) => fact.field === field && fact.state === 'confirmed')
  if (!has('upstream') && !has('downstream')) return null
  const side = (field: 'upstream' | 'downstream') => (
    <Fact field={field} company={props.company} act={props.act} onEdit={() => props.onEdit(field)} className='h-full'>
      {(fact) => <TranslatedText text={String(fact.value)} />}
    </Fact>
  )
  const arrow = <ArrowRight size={16} weight='bold' className='mx-auto shrink-0 text-neutral-300 max-sm:rotate-90' aria-hidden />
  return (
    <div className='grid grid-cols-1 items-center gap-2 sm:col-span-6 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto_minmax(0,1fr)]'>
      {side('upstream')}
      {arrow}
      <span className='mx-auto flex max-w-40 flex-col items-center gap-1.5 px-1 text-center'>
        <span className='grid size-11 place-items-center rounded-2xl bg-[#0a7cff] text-white'>
          <Factory size={22} weight='fill' />
        </span>
        <span className='line-clamp-2 text-[12px] font-medium text-neutral-700'>{props.name ?? t('Your company')}</span>
      </span>
      {arrow}
      {side('downstream')}
    </div>
  )
}

/** The places the company works, each with a bar for its people. */
function Sites(props: { sites: Site[] }) {
  const { t } = useTranslation()
  const most = Math.max(1, ...props.sites.map((site) => site.headcount ?? 0))
  const total = props.sites.reduce((sum, site) => sum + (site.headcount ?? 0), 0)
  return (
    <div className='grid gap-3'>
      {total > 0 && props.sites.length > 1 && (
        <p className='flex items-center gap-1.5 text-[13px] text-neutral-600 tabular-nums'>
          <UsersThree size={16} weight='duotone' className='text-[#0a7cff]' />
          {t('{{people}} people in total', { people: formatAmount(total) })}
        </p>
      )}
      <ul className='grid gap-3'>
        {props.sites.map((site) => (
          <li key={`${site.name}-${site.address}`} className='grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3'>
            <span className={`grid size-8 place-items-center rounded-xl ${site.kind === 'hq' ? 'bg-[#0a7cff]/10 text-[#0a7cff]' : 'bg-ink/[0.05] text-neutral-600'}`}>
              {site.kind === 'hq' ? <Buildings size={16} weight='fill' /> : <MapPin size={16} weight='fill' />}
            </span>
            <span className='min-w-0'>
              <span className='block truncate text-[14px] font-medium'>
                <TranslatedText text={site.name} />
                {site.kind === 'hq' && <span className='ml-1.5 text-[12px] font-normal text-neutral-500'>{t('Headquarters')}</span>}
              </span>
              {site.address && site.address !== site.name && <span className='block truncate text-[12px] text-neutral-500'>{site.address}</span>}
            </span>
            <span className='text-[14px] font-semibold tabular-nums'>{site.headcount === null ? <span className='font-normal text-neutral-400'>—</span> : formatAmount(site.headcount)}</span>
            {site.headcount !== null && (
              <span className='col-span-2 col-start-2 mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink/[0.05]' aria-hidden>
                <span className='box-bar block h-full rounded-full bg-[#0a7cff]' style={{ width: `${Math.max(2, (site.headcount / most) * 100)}%` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

const LISTS: CompanyField[] = ['products', 'colors']
const input = 'w-full rounded-2xl border border-ink/[0.1] bg-surface px-3.5 py-2.5 text-[16px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-[#0a7cff] md:text-[15px]'

/** Changes one value by hand, sets who sees it, or takes it out. */
function Edit(props: { field: CompanyField; company: Company; act: Act; onClose: () => void }) {
  const { t } = useTranslation()
  const { field } = props
  const fact = props.company.facts.find((item) => item.field === field && item.state === 'proposed') ?? props.company.facts.find((item) => item.field === field && item.state === 'confirmed')
  const [text, setText] = useState(() => (Array.isArray(fact?.value) && field !== 'sites' ? (fact.value as string[]).join(', ') : typeof fact?.value === 'string' ? fact.value : ''))
  const [sites, setSites] = useState<Site[]>(() => (field === 'sites' && fact ? (fact.value as Site[]) : [{ kind: 'hq', name: '', address: '', headcount: null }]))
  const [file, setFile] = useState<{ file: File; url: string } | null>(null)
  const [only, setOnly] = useState(fact?.admins_only ?? field === 'revenue')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => () => void (file && URL.revokeObjectURL(file.url)), [file])
  const site = (index: number, change: Partial<Site>) => setSites((list) => list.map((item, at) => (at === index ? { ...item, ...change } : item)))
  const run = async (work: () => Promise<Company>) => {
    setBusy(true)
    if (await props.act(work)) props.onClose()
    else setBusy(false)
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      if (field === 'logo') return file ? companyApi.set('logo', { value: { attachment: (await api.upload(file.file)).id }, admins_only: only }) : companyApi.set('logo', { admins_only: only })
      const value: CompanyValue = field === 'sites' ? sites.filter((item) => item.name.trim() || item.address.trim()) : LISTS.includes(field) ? text.split(/[,;，、；\n]/).map((item) => item.trim()) : text
      return companyApi.set(field, { value, admins_only: only })
    })
  }
  const ready = field === 'logo' ? file !== null || fact?.state === 'confirmed' : field === 'sites' ? sites.some((item) => item.name.trim() || item.address.trim()) : text.trim() !== ''
  return (
    <Sheet label={t(NAMES[field])} onClose={props.onClose}>
      <form onSubmit={save} className='grid gap-5 px-5 pb-6'>
        <h2 className='pr-8 text-[22px] font-semibold tracking-[-0.02em] text-neutral-950'>{t(NAMES[field])}</h2>
        {field === 'logo' ? (
          <>
            <input ref={picker} type='file' accept='image/*' className='sr-only' tabIndex={-1} aria-label={t('Logo')} onChange={(event) => event.target.files?.[0] && setFile({ file: event.target.files[0], url: URL.createObjectURL(event.target.files[0]) })} />
            <button type='button' onClick={() => picker.current?.click()} className='t-press grid min-h-44 place-items-center rounded-[20px] border-2 border-dashed border-ink/[0.12] bg-white p-6 hover:border-[#0a7cff]/50'>
              {file || fact ? (
                <img src={file ? file.url : companyApi.logoUrl(fact!.updated_at, fact!.state === 'proposed')} alt={t('Logo')} className='max-h-32 max-w-full object-contain' />
              ) : (
                <span className='flex items-center gap-2 text-[14px] font-medium text-[#0a7cff]'>
                  <UploadSimple size={18} />
                  {t('Choose a picture')}
                </span>
              )}
            </button>
          </>
        ) : field === 'sites' ? (
          <div className='grid gap-3'>
            {sites.map((item, index) => (
              <div key={index} className='grid gap-2 rounded-[20px] bg-ink/[0.03] p-3'>
                <div className='flex items-center gap-2'>
                  <Segmented label={t('Kind')} value={item.kind} onChange={(kind) => site(index, { kind })} options={[{ value: 'hq', label: t('Headquarters') }, { value: 'branch', label: t('Branch') }]} className='flex-1' />
                  <button type='button' aria-label={t('Remove')} onClick={() => setSites((list) => list.filter((_, at) => at !== index))} className='t-press t-press--icon grid size-8 shrink-0 place-items-center rounded-full text-neutral-500 hover:bg-ink/[0.06]'>
                    <Trash size={15} />
                  </button>
                </div>
                <input value={item.name} maxLength={120} aria-label={t('Name')} placeholder={t('Name')} onChange={(event) => site(index, { name: event.target.value })} className={input} />
                <input value={item.address} maxLength={300} aria-label={t('Address')} placeholder={t('Address')} onChange={(event) => site(index, { address: event.target.value })} className={input} />
                <input value={item.headcount ?? ''} inputMode='numeric' aria-label={t('Number of people')} placeholder={t('Number of people')} onChange={(event) => site(index, { headcount: Number(event.target.value.replace(/\D/g, '')) || null })} className={input} />
              </div>
            ))}
            <Button className='gap-1.5' onClick={() => setSites((list) => [...list, { kind: list.length === 0 ? 'hq' : 'branch', name: '', address: '', headcount: null }])}>
              <Plus size={14} weight='bold' />
              {t('Add a place')}
            </Button>
          </div>
        ) : (
          <textarea
            autoFocus
            rows={field === 'business' ? 5 : 3}
            value={text}
            maxLength={1000}
            aria-label={t(NAMES[field])}
            placeholder={field === 'products' ? t('Separate with commas') : field === 'colors' ? '#0a7cff, #111111' : ''}
            onChange={(event) => setText(event.target.value)}
            className={`${input} resize-none`}
          />
        )}
        <div className='flex items-center gap-3'>
          <LockSimple size={16} className='text-neutral-500' />
          <span className='flex-1 text-[14px] text-neutral-800'>{t('Only admins see this')}</span>
          <Toggle label={t('Only admins see this')} checked={only} onChange={setOnly} />
        </div>
        <div className='flex gap-2'>
          {fact && (
            <Button aria-label={t('Delete')} disabled={busy} onClick={() => void run(() => companyApi.remove(field))}>
              <Trash size={16} />
            </Button>
          )}
          <Button type='submit' variant='primary' disabled={busy || !ready} className='flex-1'>
            {t('Save')}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

/** On an admin's home until the profile is in force: the first thing worth doing. */
export function CompanyNudge(props: { onOpen: () => void }) {
  const { t } = useTranslation()
  const [company, setCompany] = useState<Company | null>(null)
  useEffect(() => {
    companyApi.get().then(setCompany, () => undefined)
  }, [])
  if (!company?.can_edit) return null
  const waiting = company.facts.filter((fact) => fact.state === 'proposed').length
  if (waiting === 0 && company.facts.some((fact) => fact.state === 'confirmed')) return null
  return (
    <button type='button' onClick={props.onOpen} className='box-reveal t-press mb-6 flex w-full items-center gap-3.5 rounded-[22px] border border-[#0a7cff]/20 bg-[#0a7cff]/[0.05] p-3.5 text-left hover:bg-[#0a7cff]/[0.08]'>
      <span className='grid size-11 shrink-0 place-items-center rounded-2xl bg-[#0a7cff] text-white'>
        <Buildings size={22} weight='fill' />
      </span>
      <span className='min-w-0 flex-1'>
        <span className='block text-[15px] font-semibold text-neutral-950'>{waiting > 0 ? t('{{count}} found, waiting for you', { count: waiting }) : t('Let Ebox get to know your company')}</span>
        <span className='block truncate text-[13px] text-neutral-600'>{waiting > 0 ? t('Company profile') : t('Give the website or a deck; Ebox fills in the rest.')}</span>
      </span>
      <ArrowRight size={16} weight='bold' className='shrink-0 text-[#0a7cff]' />
    </button>
  )
}
