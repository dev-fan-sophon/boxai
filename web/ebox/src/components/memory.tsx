import { Brain, CheckCircle, CircleNotch, Plus, UsersThree } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { memoryApi } from '../api-memory'
import type { MemoryOffer } from '../api-memory'
import { ease, MOTION, reduced } from '../motion'
import { message } from './box'
import { Button } from './button'
import { toast } from './liquid-glass/glass-toast'
import { TranslatedText } from './translatable'

/** Plain words Ebox keeps in mind: write them as you would tell a colleague. Examples are added with a tap. */
function MemoryText(props: { label: string; value: string; max: number; placeholder: string; examples: string[]; saving: string; onSave: (text: string, was: string) => Promise<string> }) {
  const { t } = useTranslation()
  const [saved, setSaved] = useState(props.value)
  const [text, setText] = useState(props.value)
  const [busy, setBusy] = useState(false)
  const dirty = text.trim() !== saved
  const left = props.examples.filter((example) => !text.includes(example))
  const save = async () => {
    setBusy(true)
    try {
      const next = await props.onSave(text, saved)
      setSaved(next)
      setText(next)
    } catch (error) {
      toast.error(t(message(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='grid gap-2.5'>
      <textarea
        aria-label={props.label}
        value={text}
        rows={3}
        maxLength={props.max}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        placeholder={props.placeholder}
        className='field-sizing-content max-h-80 min-h-24 w-full resize-none rounded-2xl border border-ink/[0.1] bg-surface px-3.5 py-3 text-[14px] leading-relaxed text-neutral-900 outline-none focus:border-[#0a7cff] focus:shadow-[0_0_0_3px_rgba(10,124,255,0.15)] disabled:opacity-60'
      />
      <div className='flex flex-wrap items-center gap-1.5'>
        {left.map((example) => (
          <button
            key={example}
            type='button'
            disabled={busy}
            onClick={() => setText((current) => (current.trim() ? `${current.trimEnd()}\n${example}` : example))}
            className='t-press inline-flex min-h-8 items-center gap-1 rounded-full bg-ink/[0.04] px-3 text-[13px] text-neutral-700 hover:bg-ink/[0.08]'
          >
            <Plus size={12} weight='bold' className='text-neutral-400' />
            {example}
          </button>
        ))}
        <AnimatePresence>
          {(dirty || busy) && (
            <motion.span key='save' className='ml-auto' initial={{ opacity: 0 }} animate={{ opacity: 1, transition: ease(MOTION.overlayEnter, reduced()) }} exit={{ opacity: 0, transition: ease(MOTION.overlayExit, reduced()) }}>
              <Button size='sm' variant='primary' disabled={busy} onClick={() => void save()}>
                {busy && <CircleNotch size={14} className='t-spinner mr-1.5 animate-spin' />}
                {busy ? props.saving : t('Save')}
              </Button>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

/** The reader's own preferences, and what their team's admins had Ebox keep in mind. */
export function PersonalMemory(props: { onTeam: () => void }) {
  const { t } = useTranslation()
  const [memory, setMemory] = useState<{ personal: string; team: string | null } | null>(null)
  useEffect(() => {
    memoryApi.get().then(setMemory, (error: unknown) => toast.error(t(message(error))))
  }, [t])
  if (!memory) return <div className='skeleton m-4 h-24 rounded-2xl' aria-busy />
  return (
    <>
      <div className='p-4'>
        <MemoryText
          label={t('Personalized memory')}
          value={memory.personal}
          max={2000}
          placeholder={t('How do you want Ebox to answer you?')}
          examples={[t('Start with the conclusion'), t('Write amounts in Vietnamese dong'), t('Use tables for comparisons')]}
          saving={t('Saving…')}
          onSave={async (text, was) => {
            const next = (await memoryApi.savePersonal(text, was)).text
            toast.success(t('Ebox will keep this in mind'))
            return next
          }}
        />
      </div>
      {memory.team !== null && (
        <button type='button' onClick={props.onTeam} className='t-hover flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-ink/[0.02]'>
          <span className='flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-ink/[0.05] text-neutral-600'>
            <UsersThree size={16} />
          </span>
          <span className='min-w-0 flex-1'>
            <span className='block text-[14px] font-medium text-neutral-900'>{t('Team memory')}</span>
            <span className='mt-0.5 line-clamp-2 block text-[12px] leading-snug text-neutral-500'>{memory.team ? <TranslatedText text={memory.team} /> : t('Trade terms and habits, shared by the whole team')}</span>
          </span>
        </button>
      )}
    </>
  )
}

/** The team's paragraph; `onSaved` reloads the terms Ebox worked out of it. */
export function TeamMemory(props: { admin: boolean; onSaved: () => void }) {
  const { t } = useTranslation()
  const [memory, setMemory] = useState<string | null>(null)
  useEffect(() => {
    memoryApi.get().then(({ team }) => setMemory(team ?? ''), (error: unknown) => toast.error(t(message(error))))
  }, [t])
  if (memory === null) return <div className='skeleton h-24 rounded-2xl' aria-busy />
  if (!props.admin) {
    return memory ? <p className='text-[14px] leading-relaxed whitespace-pre-wrap text-neutral-800'><TranslatedText text={memory} /></p> : <p className='text-[13px] text-neutral-500'>{t('Your team’s admins have not written anything yet.')}</p>
  }
  return (
    <MemoryText
      label={t('Team memory')}
      value={memory}
      max={4000}
      placeholder={t('For example: “Kho A” is our tool room. A “PO” is a purchase order over 20 million dong. We write dates as day/month/year.')}
      examples={[]}
      saving={t('Working out each language…')}
      onSave={async (text, was) => {
        const saved = await memoryApi.saveTeam(text, was)
        if (saved.terms_ready) toast.success(t('Ebox will keep this in mind'))
        else toast.error(t('Saved, but the terms could not be worked out in each language. Change the text and save again to retry.'))
        props.onSaved()
        return saved.text
      }}
    />
  )
}

/** "Shall I remember this?" One tap keeps it. Only the person Ebox asked sees it. */
export function MemoryOfferCard(props: { id: string }) {
  const { t } = useTranslation()
  const [offer, setOffer] = useState<MemoryOffer | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    memoryApi.offer(props.id).then(setOffer, () => undefined)
  }, [props.id])
  if (!offer) return null
  const decide = async (choice: 'mine' | 'team' | 'dismissed') => {
    setBusy(true)
    try {
      setOffer(await memoryApi.decide(offer.id, choice))
    } catch (error) {
      toast.error(t(message(error)))
      memoryApi.offer(props.id).then(setOffer, () => undefined)
    } finally {
      setBusy(false)
    }
  }
  const kept = offer.state === 'mine' || offer.state === 'team'
  // What they asked for leads: for the whole team, or for themselves.
  const teamFirst = offer.team && offer.can_team
  return (
    <section aria-label={t('Remember this?')} className='box-reveal my-2.5 rounded-[20px] border border-ink/[0.08] bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]'>
      <div className='flex items-start gap-3'>
        <span className='flex size-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600'>
          <Brain size={18} weight='duotone' />
        </span>
        <div className='min-w-0 flex-1'>
          <p className='text-[12px] text-neutral-500'>{t('Remember this?')}</p>
          <p className='mt-0.5 text-[15px] font-medium text-neutral-950 [overflow-wrap:anywhere]'>
            <TranslatedText text={offer.text} />
          </p>
          {offer.replaces && offer.state === 'waiting' && (
            <p className='mt-0.5 text-[13px] text-neutral-500 line-through decoration-neutral-400 [overflow-wrap:anywhere]'>
              <TranslatedText text={offer.replaces} />
            </p>
          )}
        </div>
      </div>
      {kept ? (
        <p className='mt-3 flex items-center gap-1.5 text-[13px] font-medium text-emerald-700' role='status'>
          <CheckCircle size={16} weight='fill' />
          {offer.state === 'team' ? t('Kept for the whole team') : t('Kept, for your conversations only')}
        </p>
      ) : offer.state === 'dismissed' ? (
        <p className='mt-3 text-[13px] text-neutral-500'>{t('Not kept')}</p>
      ) : (
        <div className='mt-3 flex flex-wrap gap-2'>
          <Button size='sm' variant='primary' disabled={busy} onClick={() => void decide(teamFirst ? 'team' : 'mine')}>
            {teamFirst ? t('Remember for the team') : t('Remember')}
          </Button>
          {offer.can_team && (
            <Button size='sm' disabled={busy} onClick={() => void decide(teamFirst ? 'mine' : 'team')}>
              {teamFirst ? t('Only for me') : t('Remember for the team')}
            </Button>
          )}
          <Button size='sm' disabled={busy} onClick={() => void decide('dismissed')}>
            {t('Just this once')}
          </Button>
        </div>
      )}
    </section>
  )
}
