import { ArrowsClockwise, CheckCircle, CircleNotch, MagnifyingGlass, Plus, Scroll, SquaresFour, UploadSimple, UsersThree, X } from '@phosphor-icons/react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { spaceApi } from '../api'
import type { Space } from '../api'
import { rulesApi } from '../api-rules'
import type { Rule, Rulebook, RuleScope } from '../api-rules'
import { formatDay } from '../format'
import { openFile } from '../open-file'
import { useTranslatedMap } from '../translation'
import { message, SPACE_CHANGED } from './box'
import { Button } from './button'
import { Check, Picker } from './controls'
import { FileEditCard } from './file-cards'
import { daysUntil, leaf, TypeTile } from './file-kinds'
import { toast } from './liquid-glass/glass-toast'
import { TEMPLATE_LOOKS } from './space'
import { SubtleNumber } from './subtle-number'
import { TrackerRow } from './tracker-row'
import { TranslatedText } from './translatable'

/**
 * The company's rules in one place. An admin drops documents in, Ebox says which desks each applies to,
 * and one confirmation puts them in force. Everyone else reads the ones that reach them.
 */

const CARD = 'rounded-[20px] border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
const lookOf = (template: string | null | undefined) => (template && TEMPLATE_LOOKS[template]) || { icon: SquaresFour, tone: 'bg-ink/[0.05] text-neutral-500' }

/** What the document is, unless its name already says so. */
const about = ({ file }: Rule) => (file.facts?.headline && file.facts.headline !== title(file.path) ? file.facts.headline : null)
const title = (path: string) => leaf(path).replace(/\.[a-z0-9]{1,5}$/i, '')

/** The rulebook, followed while Ebox reads something in it. */
export function useRulebook(on: boolean) {
  const [book, setBook] = useState<Rulebook | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const load = useCallback(() => {
    if (!on) return
    rulesApi.get().then(
      (next) => {
        setBook(next)
        setFailed(null)
      },
      (error: unknown) => setFailed(error)
    )
  }, [on])
  useEffect(() => {
    load()
    window.addEventListener(SPACE_CHANGED, load)
    return () => window.removeEventListener(SPACE_CHANGED, load)
  }, [load])
  const reading = book?.rules.some((rule) => rule.state === 'reading' || rule.file.status === 'processing' || rule.file.summary_state === 'reading')
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [reading, load])
  return { book, setBook, failed, load }
}

/** How much on the rules page waits for an admin. */
export function rulesWaiting(book: Rulebook | null): number {
  return book?.can_edit ? book.rules.filter((rule) => rule.state === 'waiting').length + book.edits.length : 0
}

/** Which desks follow a rule, and whether everyone may read it: tap a desk to take it off, or add one. */
export function RuleScopeEditor(props: { spaces: Space[]; scope: RuleScope; /** Already limited to some roles. */ limited: boolean; /** Shown beside the opened file, where the roles are. */ beside?: boolean; disabled?: boolean; onChange: (scope: RuleScope) => void }) {
  const { t } = useTranslation()
  const { scope } = props
  const tr = useTranslatedMap(props.spaces.map((space) => space.name))
  const chosen = scope.desks.flatMap((id) => props.spaces.find((space) => space.id === id) ?? [])
  // A desk the whole team can open shows its rules to the whole team.
  const wide = scope.open || props.limited ? undefined : chosen.find((space) => space.visibility === 'workspace')
  const rest = props.spaces.filter((space) => !scope.desks.includes(space.id))
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {chosen.map((space) => {
        const look = lookOf(space.template)
        return (
          <button
            key={space.id}
            type='button'
            disabled={props.disabled}
            aria-label={t('Take {{desk}} off', { desk: tr(space.name) })}
            onClick={() => props.onChange({ ...scope, desks: scope.desks.filter((id) => id !== space.id) })}
            className='t-press group flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-ink/[0.08] bg-surface pr-2.5 pl-1.5 text-[13px] font-medium text-neutral-800 hover:bg-ink/[0.03]'
          >
            <span className={`flex size-6 shrink-0 items-center justify-center rounded-full ${look.tone}`}>
              <look.icon size={14} weight='fill' />
            </span>
            <span className='truncate'>{tr(space.name)}</span>
            <X size={11} weight='bold' className='shrink-0 text-neutral-400 group-hover:text-neutral-800' />
          </button>
        )
      })}
      {rest.length > 0 && (
        <Picker
          label={t('Add a desk')}
          placeholder={t('Add a desk')}
          value={null}
          disabled={props.disabled}
          onChange={(id) => id && props.onChange({ ...scope, desks: [...scope.desks, id] })}
          options={rest.map((space) => ({ value: space.id, label: tr(space.name) }))}
        />
      )}
      <button
        type='button'
        role='switch'
        aria-checked={scope.open}
        disabled={props.disabled}
        onClick={() => props.onChange({ ...scope, open: !scope.open })}
        className={`t-press flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${scope.open ? 'bg-[#0a7cff]/10 text-[#0a6ce0]' : 'bg-ink/[0.05] text-neutral-500 hover:bg-ink/[0.08]'}`}
      >
        <UsersThree size={15} weight={scope.open ? 'fill' : 'regular'} />
        {scope.open ? t('Everyone can read it') : t('People on these desks can read it')}
      </button>
      {wide && <p className='w-full text-[12px] text-amber-700'>{props.beside ? t('{{desk}} is open to the whole team, so everyone can read this. To limit it, choose the roles below.', { desk: tr(wide.name) }) : t('{{desk}} is open to the whole team, so everyone can read this. To limit it, open the file and choose the roles.', { desk: tr(wide.name) })}</p>}
    </div>
  )
}

/** A rule waiting for its desks: Ebox's suggestion, which an admin may change before confirming all of them. */
function WaitingRule(props: { rule: Rule; index: number; spaces: Space[]; scope: RuleScope; replace: boolean; busy: boolean; onScope: (scope: RuleScope) => void; onReplace: (on: boolean) => void; onDecline: () => void }) {
  const { t } = useTranslation()
  const { rule } = props
  const reading = rule.state === 'reading'
  return (
    <TrackerRow index={props.index} className='grid grid-cols-[minmax(0,1fr)] gap-2.5 border-t border-ink/[0.06] py-3.5 first:border-t-0'>
      <div className='flex items-center gap-3'>
        <button type='button' onClick={() => openFile({ space: rule.space_id, file: rule.file.id })} className='t-hover -m-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left [@media(hover:hover)]:hover:bg-ink/[0.03]'>
          <TypeTile name={rule.file.path} />
          <span className='min-w-0 flex-1'>
            <span className='block truncate text-[14px] font-medium text-neutral-900'>{leaf(rule.file.path)}</span>
            <span className='block truncate text-[12px] text-neutral-500'>
              {reading ? <span className='t-shimmer text-violet-600'>{t('Ebox is reading it…')}</span> : rule.doubtful ? <span className='text-amber-700'>{t('This does not look like a rule')}</span> : about(rule) ? <TranslatedText text={about(rule)!} /> : rule.from ? <TranslatedText text={rule.from} /> : null}
            </span>
          </span>
        </button>
        <button type='button' disabled={props.busy} onClick={props.onDecline} className='t-press min-h-9 shrink-0 rounded-full px-3 text-[13px] text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-900'>
          {rule.from ? t('Not a rule') : t('Remove')}
        </button>
      </div>
      {reading ? (
        <div className='flex gap-1.5 sm:pl-[52px]' aria-hidden>
          <span className='skeleton h-9 w-28 rounded-full' />
          <span className='skeleton h-9 w-20 rounded-full' />
        </div>
      ) : (
        <div className='grid gap-2 sm:pl-[52px]'>
          <RuleScopeEditor spaces={props.spaces} limited={(rule.file.audience?.length ?? 0) > 0} scope={props.scope} disabled={props.busy} onChange={props.onScope} />
          {rule.replaces && (
            <Check checked={props.replace} disabled={props.busy} onChange={props.onReplace}>
              {t('It replaces {{name}}', { name: leaf(rule.replaces.path) })}
            </Check>
          )}
        </div>
      )}
    </TrackerRow>
  )
}

/** One rule in force: what it is and, as icons, who follows it. */
function RuleRow(props: { rule: Rule; index: number; /** When the rule that replaces it starts. */ until?: string | null }) {
  const { t } = useTranslation()
  const { rule } = props
  const tr = useTranslatedMap(rule.desks.map((desk) => desk.name))
  const later = rule.file.effective_from && daysUntil(rule.file.effective_from) > 0 ? rule.file.effective_from : null
  // Its replacement may start later; until then this one applies.
  const until = props.until && daysUntil(props.until) > 0 ? props.until : null
  const old = rule.file.state === 'superseded' && !until
  const badge = later ? t('In force from {{date}}', { date: formatDay(later) }) : old ? t('Replaced') : until ? t('Applies until {{date}}', { date: formatDay(until) }) : null
  return (
    <TrackerRow index={props.index}>
      <button type='button' onClick={() => openFile({ space: rule.space_id, file: rule.file.id })} className={`t-hover flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-left [@media(hover:hover)]:hover:bg-ink/[0.04] ${old ? 'opacity-60' : ''}`}>
        <TypeTile name={rule.file.path} />
        <span className='min-w-0 flex-1'>
          <span className='flex items-center gap-1.5'>
            <span className='truncate text-[14px] font-medium text-neutral-900'>{leaf(rule.file.path)}</span>
            {rule.file.version > 1 && <span className='shrink-0 rounded bg-ink/[0.05] px-1 text-[10px] font-semibold text-neutral-600'>v{rule.file.version}</span>}
          </span>
          <span className='flex min-w-0 items-center gap-1.5 text-[12px] text-neutral-500'>
            {badge && <span className='shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700'>{badge}</span>}
            <span className={`truncate ${badge ? 'max-sm:hidden' : ''}`}>
              {rule.file.status === 'processing' || rule.file.summary_state === 'reading' ? <span className='t-shimmer text-violet-600'>{t('Ebox is reading it…')}</span> : about(rule) ? <TranslatedText text={about(rule)!} /> : null}
            </span>
          </span>
        </span>
        <span className='flex shrink-0 items-center -space-x-1.5'>
          {rule.desks.slice(0, 5).map((desk) => {
            const look = lookOf(desk.template)
            return (
              <span key={desk.id} title={tr(desk.name)} className='rounded-full bg-surface p-[2px]'>
                <span className={`flex size-7 items-center justify-center rounded-full ${look.tone}`}>
                  <look.icon size={15} weight='fill' />
                </span>
                <span className='sr-only'>{tr(desk.name)}</span>
              </span>
            )
          })}
          {rule.desks.length > 5 && <span className='pl-3 text-[12px] text-neutral-500 tabular-nums'>+{rule.desks.length - 5}</span>}
        </span>
        {rule.open && <UsersThree size={17} weight='fill' className='shrink-0 text-[#0a7cff]' aria-label={t('Everyone can read it')} />}
      </button>
    </TrackerRow>
  )
}

export function RulesPage(props: { spaces: Space[] }) {
  const { t } = useTranslation()
  const { book, setBook, failed, load } = useRulebook(true)
  const [sending, setSending] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  // What the admin changed about Ebox's suggestions, by rule.
  const [scopes, setScopes] = useState<Record<string, RuleScope>>({})
  const [both, setBoth] = useState<string[]>([])
  const [desk, setDesk] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const tr = useTranslatedMap(props.spaces.map((space) => space.name))

  const run = async (work: () => Promise<Rulebook>, done?: string) => {
    setBusy(true)
    try {
      setBook(await work())
      if (done) toast.success(done)
      window.dispatchEvent(new Event(SPACE_CHANGED))
    } catch (error) {
      toast.error(t(message(error)))
      load()
    } finally {
      setBusy(false)
    }
  }
  const add = async (files: File[]) => {
    setSending((names) => [...names, ...files.map((file) => file.name)])
    // One after another, so the last answer is the whole page.
    for (const file of files) {
      try {
        setBook(await rulesApi.add(file))
      } catch (error) {
        toast.error(t('Could not upload {{name}}', { name: file.name }), { description: t(message(error)) })
      } finally {
        setSending((names) => names.filter((_, index) => index !== names.indexOf(file.name)))
      }
    }
  }

  if (!book) {
    return (
      <div className='mx-auto w-full max-w-4xl px-4 pt-2 md:px-8'>
        {failed ? (
          <div className='grid justify-items-center gap-3 py-16 text-[14px] text-neutral-500'>
            {t(message(failed))}
            <Button onClick={load}>{t('Try again')}</Button>
          </div>
        ) : (
          <div className='skeleton h-72 rounded-[20px]' aria-busy />
        )}
      </div>
    )
  }

  // What Ebox doubts comes last, and never holds up the rest.
  const pending = book.rules.filter((rule) => rule.state !== 'confirmed').sort((a, b) => Number(a.doubtful) - Number(b.doubtful))
  const inForce = book.rules.filter((rule) => rule.state === 'confirmed').sort((a, b) => a.file.state.localeCompare(b.file.state) || a.file.path.localeCompare(b.file.path))
  const active = inForce.filter((rule) => rule.file.state === 'active')
  const scopeOf = (rule: Rule): RuleScope => scopes[rule.id] ?? { desks: rule.desks.map((item) => item.id), open: rule.open }
  const waiting = pending.filter((rule) => rule.state === 'waiting')
  const settled = waiting.filter((rule) => scopeOf(rule).open || scopeOf(rule).desks.length > 0)
  const words = query.trim().toLowerCase()
  const shown = inForce.filter((rule) => (!desk || rule.desks.some((item) => item.id === desk)) && (!words || `${rule.file.path} ${rule.file.facts?.headline ?? ''} ${rule.file.summary ?? ''}`.toLowerCase().includes(words)))
  const followed = props.spaces.filter((space) => active.some((rule) => rule.desks.some((item) => item.id === space.id)))
  const confirm = () =>
    run(() => rulesApi.confirm(settled.map((rule) => ({ id: rule.id, ...scopeOf(rule), replace: rule.replaces !== null && !both.includes(rule.id) }))), t('In force. Ebox follows them from now on.'))
  const nothing = inForce.length === 0 && pending.length === 0 && sending.length === 0

  return (
    <div
      className='min-h-0 flex-1 overflow-y-auto'
      onDragOver={(event) => {
        if (!book.can_edit || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(event) => {
        setDragging(false)
        if (!book.can_edit) return
        event.preventDefault()
        void add([...event.dataTransfer.files])
      }}
    >
      <div className='mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-10 md:px-8'>
        <h1 className='text-[22px] font-semibold tracking-[-0.02em] text-neutral-950 md:text-[26px]'>
          {t('Company rules')}
          {active.length > 0 && <SubtleNumber value={active.length} className='ml-2 text-[16px] font-normal text-neutral-500' />}
        </h1>

        {book.can_edit && (
          <>
            <input
              ref={picker}
              type='file'
              multiple
              hidden
              onChange={(event) => {
                void add([...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            <button
              type='button'
              onClick={() => picker.current?.click()}
              className={`t-hover flex w-full items-center gap-3 rounded-[20px] border-[1.5px] border-dashed ${nothing ? 'flex-col px-6 py-12 text-center' : 'px-4 py-3.5 text-left'} ${dragging ? 'border-[#0a7cff] bg-[#0a7cff]/[0.06]' : 'border-ink/[0.14] bg-surface/60 [@media(hover:hover)]:hover:border-ink/[0.24]'}`}
            >
              <span className={`t-hover flex shrink-0 items-center justify-center rounded-xl ${nothing ? 'size-12' : 'size-10'} ${dragging ? 'bg-[#0a7cff] text-white' : 'bg-[#0a7cff]/10 text-[#0a7cff]'}`}>
                {sending.length > 0 ? <CircleNotch size={18} className='t-spinner animate-spin' /> : <UploadSimple size={18} />}
              </span>
              <span className='min-w-0'>
                <span className='block text-[15px] font-medium text-neutral-900'>{sending.length > 0 ? t('Uploading {{count}}…', { count: sending.length }) : t('Drop your handbook, policies, and procedures here')}</span>
                <span className='block text-[13px] text-neutral-500'>{t('Ebox says which desks follow each one. You confirm once.')}</span>
              </span>
            </button>
          </>
        )}

        {book.can_edit && book.candidates.length > 0 && (
          <section className='box-reveal flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-amber-50 p-4'>
            <span className='flex shrink-0 -space-x-5'>
              {book.candidates.slice(0, 3).map((item) => (
                <span key={item.file_id} className='rounded-xl ring-2 ring-amber-50'>
                  <TypeTile name={item.path} />
                </span>
              ))}
            </span>
            <span className='min-w-0 flex-[1_1_14rem] text-[14px] font-medium text-amber-900'>{t('{{count}} files on your desks look like rules', { count: book.candidates.length })}</span>
            <Button variant='primary' disabled={busy} onClick={() => void run(() => rulesApi.collect(book.candidates.map(({ space_id, file_id }) => ({ space_id, file_id }))))}>
              {t('Bring them here')}
            </Button>
          </section>
        )}

        {pending.length > 0 && (
          <section aria-label={t('Who follows these?')} className={`${CARD} box-reveal`}>
            <h2 className='px-4 pt-4 text-[16px] font-semibold text-neutral-950 md:px-5'>{t('Who follows these?')}</h2>
            <ul className='px-4 md:px-5'>
              <AnimatePresence initial={false}>
                {pending.map((rule, index) => (
                  <WaitingRule
                    key={rule.id}
                    rule={rule}
                    index={index}
                    spaces={props.spaces}
                    scope={scopeOf(rule)}
                    replace={!both.includes(rule.id)}
                    busy={busy}
                    onScope={(scope) => setScopes((current) => ({ ...current, [rule.id]: scope }))}
                    onReplace={(on) => setBoth((current) => (on ? current.filter((id) => id !== rule.id) : [...current, rule.id]))}
                    onDecline={() => void run(() => rulesApi.decline(rule.id))}
                  />
                ))}
              </AnimatePresence>
            </ul>
            {settled.length > 0 && (
              <footer className='flex flex-wrap items-center gap-3 border-t border-ink/[0.06] p-4 md:px-5'>
                <Button variant='primary' disabled={busy} onClick={() => void confirm()}>
                  {busy ? <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' /> : <CheckCircle size={16} weight='fill' className='mr-1.5' />}
                  {t('Confirm {{count}}', { count: settled.length })}
                </Button>
                {settled.length < waiting.length && <span className='text-[13px] text-neutral-500'>{t('The ones without a desk stay here.')}</span>}
              </footer>
            )}
          </section>
        )}

        {book.edits.map((edit) => (
          <FileEditCard key={edit.id} space={edit.space_id} edit={edit.id} readOnly={false} />
        ))}

        {inForce.length > 0 && (
          <section className={`${CARD} p-3`}>
            <div className='flex flex-wrap items-center gap-2 px-1 pb-2'>
              <div className='flex min-w-0 flex-[1_1_16rem] gap-1.5 overflow-x-auto [scrollbar-width:none]'>
                {followed.map((space) => {
                  const look = lookOf(space.template)
                  const on = desk === space.id
                  return (
                    <button key={space.id} type='button' aria-pressed={on} onClick={() => setDesk(on ? null : space.id)} className={`t-press flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${on ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.04] text-neutral-700 hover:bg-ink/[0.07]'}`}>
                      <look.icon size={15} weight={on ? 'fill' : 'duotone'} />
                      {tr(space.name)}
                      <span className='tabular-nums opacity-60'>{active.filter((rule) => rule.desks.some((item) => item.id === space.id)).length}</span>
                    </button>
                  )
                })}
              </div>
              {inForce.length > 6 && (
                <label className='flex h-9 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-full bg-ink/[0.05] px-3.5 text-neutral-500 focus-within:ring-2 focus-within:ring-[#0a7cff]/40'>
                  <MagnifyingGlass size={14} />
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('File name or what it is about')} aria-label={t('File name or what it is about')} className='min-w-0 flex-1 bg-transparent text-[13px] text-neutral-900 outline-none placeholder:text-neutral-500' />
                </label>
              )}
            </div>
            <ul>
              <AnimatePresence key={`${desk}|${words}`} initial={false}>
                {shown.map((rule, index) => (
                  <RuleRow key={rule.id} rule={rule} index={index} until={rule.file.superseded_by && inForce.find((item) => item.file.path === rule.file.superseded_by)?.file.effective_from} />
                ))}
              </AnimatePresence>
            </ul>
            {shown.length === 0 && <p className='py-8 text-center text-[13px] text-neutral-500'>{t('No file matches.')}</p>}
          </section>
        )}

        {nothing && !book.can_edit && (
          <div className='grid justify-items-center gap-2 py-16 text-center text-[14px] text-neutral-500'>
            <Scroll size={40} weight='duotone' className='text-neutral-400' />
            {t('The company’s rules show here once an admin adds them.')}
          </div>
        )}
      </div>
    </div>
  )
}

/** The rules a desk follows, each one tap away; for an admin, also the desk's files that belong with them. */
export function DeskRules(props: { spaceId: string; onRules: () => void }) {
  const { t } = useTranslation()
  const { book } = useRulebook(true)
  const rules = (book?.rules ?? []).filter((rule) => rule.state === 'confirmed' && rule.file.state === 'active' && rule.desks.some((desk) => desk.id === props.spaceId))
  const strays = (book?.candidates ?? []).filter((item) => item.space_id === props.spaceId)
  if (rules.length === 0 && strays.length === 0) return null
  const move = async () => {
    try {
      await rulesApi.collect(strays.map(({ space_id, file_id }) => ({ space_id, file_id })))
      window.dispatchEvent(new Event(SPACE_CHANGED))
      props.onRules()
    } catch (error) {
      toast.error(t(message(error)))
    }
  }
  return (
    <section aria-label={t('Rules this desk follows')} className={`${CARD} box-reveal flex flex-wrap items-center gap-2 p-3`}>
      <button type='button' onClick={props.onRules} className='t-hover flex min-h-9 items-center gap-2 rounded-xl px-2 text-[13px] font-semibold text-neutral-900 [@media(hover:hover)]:hover:bg-ink/[0.04]'>
        <Scroll size={18} weight='duotone' className='text-[#0a7cff]' />
        {t('Rules this desk follows')}
      </button>
      {rules.map((rule) => (
        <button key={rule.id} type='button' onClick={() => openFile({ space: rule.space_id, file: rule.file.id })} className='t-press min-h-9 max-w-64 truncate rounded-full bg-ink/[0.05] px-3 text-[13px] text-neutral-800 hover:bg-ink/[0.08]'>
          {title(rule.file.path)}
        </button>
      ))}
      {strays.length > 0 && (
        <button type='button' onClick={() => void move()} className='t-press flex min-h-9 items-center gap-1.5 rounded-full bg-amber-50 px-3 text-[13px] font-medium text-amber-800 hover:bg-amber-100'>
          <Plus size={13} weight='bold' />
          {t('{{count}} files here look like rules. Move them?', { count: strays.length })}
        </button>
      )}
    </section>
  )
}

/** Beside an opened file: a rule's desks, or the offer to make a desk's file a rule. Admins only. */
export function RuleBeside(props: { fileId: string; path: string; rulebook: boolean; title: (children: ReactNode) => ReactNode; onRules: () => void }) {
  const { t } = useTranslation()
  const { book, setBook } = useRulebook(true)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (props.rulebook) spaceApi.list().then(setSpaces, () => setSpaces([]))
  }, [props.rulebook])
  if (!book?.can_edit) return null
  const act = async (work: () => Promise<Rulebook>, after?: () => void) => {
    setBusy(true)
    try {
      setBook(await work())
      window.dispatchEvent(new Event(SPACE_CHANGED))
      after?.()
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  if (props.rulebook) {
    const rule = book.rules.find((item) => item.state === 'confirmed' && item.file.path === props.path)
    if (!rule || spaces.length === 0) return null
    return props.title(<RuleScopeEditor beside spaces={spaces} limited={(rule.file.audience?.length ?? 0) > 0} disabled={busy} scope={{ desks: rule.desks.map((desk) => desk.id), open: rule.open }} onChange={(scope) => void act(() => rulesApi.change(rule.id, scope))} />)
  }
  const stray = book.candidates.find((item) => item.file_id === props.fileId)
  if (!stray) return null
  return (
    <div className='box-reveal flex flex-wrap items-center gap-2.5 rounded-2xl bg-amber-50 p-3 text-[13px] font-medium text-amber-900'>
      <Scroll size={20} weight='duotone' className='shrink-0 text-amber-700' />
      <span className='min-w-0 flex-1'>{t('This looks like a company rule. Move it there?')}</span>
      <Button size='sm' variant='primary' disabled={busy} onClick={() => void act(() => rulesApi.collect([{ space_id: stray.space_id, file_id: stray.file_id }]), props.onRules)}>
        {busy && <ArrowsClockwise size={13} className='t-spinner mr-1.5 animate-spin' />}
        {t('Move it')}
      </Button>
    </div>
  )
}
