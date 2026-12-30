import { CalendarBlank, CircleNotch, PaperPlaneTilt, PencilSimpleLine } from '@phosphor-icons/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../api'
import type { BoxTask, PreparedRequest } from '../api'
import { formatDay } from '../format'
import { openFile } from '../open-file'
import { useTranslatedMap } from '../translation'
import { agreed, message, wording } from './box'
import { Button } from './button'
import { ValueChip } from './field-value'
import { toast } from './liquid-glass/glass-toast'
import { TEMPLATE_LOOKS } from './space'
import { TranslatedText } from './translatable'

/**
 * What a discussion has come to, filled in by Ebox: the person looks it over and submits it. Until then
 * nobody else is asked for anything. To change it they just say so; there is nothing to type here.
 */
export function RequestCard(props: {
  threadId: string
  spaceId: string
  /** The desk's template, for its icon. */
  template?: string
  request: PreparedRequest
  /** Ebox is working, maybe on this very card. */
  running: boolean
  onSubmitted: (task: BoxTask) => void
  onDropped: () => void
}) {
  const { t } = useTranslation()
  const { request } = props
  const [busy, setBusy] = useState<'submit' | 'drop' | null>(null)
  const labels = [...request.values.flatMap(({ field }) => [field.label, ...(field.options ?? [])]), ...request.missing]
  const translate = useTranslatedMap(labels.filter((label) => agreed(request, label) === undefined))
  const { tr, field } = wording(request, translate)
  const look = (props.template && TEMPLATE_LOOKS[props.template]) || { icon: PaperPlaneTilt, tone: 'bg-[#0a7cff]/10 text-[#0a7cff]' }
  const run = async (kind: 'submit' | 'drop') => {
    setBusy(kind)
    try {
      if (kind === 'submit') props.onSubmitted(await api.submitRequest(props.threadId))
      else {
        await api.dropRequest(props.threadId)
        props.onDropped()
      }
    } catch (error) {
      toast.error(t(message(error)))
      setBusy(null)
    }
  }
  return (
    <section
      aria-label={t('Ready to submit')}
      className='box-reveal mt-5 overflow-hidden rounded-[22px] border border-ink/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03),0_12px_32px_-16px_rgba(0,0,0,0.18)]'
    >
      <header className='flex items-start gap-3 p-4 pb-3'>
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${look.tone}`}>
          <look.icon size={20} weight='duotone' />
        </span>
        <div className='min-w-0 flex-1'>
          <h3 className='text-[16px] leading-snug font-semibold text-neutral-950 [overflow-wrap:anywhere]'>
            <TranslatedText text={request.title} />
          </h3>
          <p className='mt-0.5 flex items-center gap-1.5 text-[12px] text-neutral-500'>
            <span className='size-1.5 shrink-0 rounded-full bg-amber-500' />
            {t('Not submitted yet')}
          </p>
        </div>
      </header>
      {(request.values.length > 0 || request.due_date) && (
        <dl className='mx-4 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-ink/[0.03] p-3.5 sm:grid-cols-3'>
          {request.values.map(({ field: item, value }) => (
            <div key={item.id} className={`min-w-0 ${typeof value === 'string' && item.type === 'text' && value.length > 40 ? 'col-span-full' : ''}`}>
              <dt className='truncate text-[12px] text-neutral-500'>{tr(item.label)}</dt>
              <dd className='mt-0.5 flex min-w-0 text-[14px] [overflow-wrap:anywhere]'>
                {/* What is submitted is what was written: a supplier's name is not translated here. */}
                {item.type === 'text' && typeof value === 'string' ? (
                  <span className='text-neutral-900'>{value}</span>
                ) : (
                  <ValueChip field={field(item)} value={value} onOpenFile={(file) => openFile({ space: props.spaceId, file })} />
                )}
              </dd>
            </div>
          ))}
          {request.due_date && (
            <div className='min-w-0'>
              <dt className='text-[12px] text-neutral-500'>{t('Due')}</dt>
              <dd className='mt-0.5 flex items-center gap-1 text-[14px] text-neutral-900 tabular-nums'>
                <CalendarBlank size={14} className='text-neutral-500' />
                {formatDay(request.due_date)}
              </dd>
            </div>
          )}
        </dl>
      )}
      {request.note && (
        <p className='px-4 pt-3 text-[13px] leading-relaxed text-neutral-600'>
          <TranslatedText text={request.note} />
        </p>
      )}
      {request.missing.length > 0 && (
        <p className='flex flex-wrap items-center gap-1.5 px-4 pt-3 text-[12px] text-amber-700'>
          {t('Still needed')}
          {request.missing.map((label) => (
            <span key={label} className='rounded-full bg-amber-50 px-2 py-0.5 font-medium'>
              {tr(label)}
            </span>
          ))}
        </p>
      )}
      {!request.can_submit ? (
        <p className='p-4 text-[12px] text-neutral-500'>{t('The people in this conversation submit it.')}</p>
      ) : (
      <footer className='flex flex-wrap items-center gap-2 p-4'>
        <Button variant='primary' disabled={busy !== null || props.running} onClick={() => void run('submit')}>
          {busy === 'submit' ? <CircleNotch size={16} className='t-spinner mr-1.5 animate-spin' /> : <PaperPlaneTilt size={16} weight='fill' className='mr-1.5' />}
          {request.deciders.length > 0 ? t('Submit for approval') : t('Submit')}
        </Button>
        <Button disabled={busy !== null || props.running} onClick={() => void run('drop')}>
          {t('Keep discussing')}
        </Button>
        <span className='flex min-w-0 items-center gap-1.5 text-[12px] text-neutral-500 sm:ml-auto'>
          {request.deciders.length > 0 ? (
            <span className='truncate'>{t('Goes to {{names}}', { names: request.deciders.slice(0, 3).join(', ') + (request.deciders.length > 3 ? ` +${request.deciders.length - 3}` : '') })}</span>
          ) : (
            <>
              <PencilSimpleLine size={14} className='shrink-0' />
              {t('To change it, just say so.')}
            </>
          )}
        </span>
      </footer>
      )}
    </section>
  )
}
