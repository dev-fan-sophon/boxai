import { X } from '@phosphor-icons/react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A panel over the page: from the right on a desk, from the bottom on a phone,
 * where it fills most of the screen. Escape or the scrim closes it. It renders
 * on the body: a block that rises into place has a transform, which would
 * otherwise pin a fixed panel inside that block.
 */
export function Sheet(props: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { t } = useTranslation()
  const { onClose } = props
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className='fixed inset-0 z-50' role='dialog' aria-modal aria-label={props.label}>
      <button type='button' aria-label={t('Close')} className='box-scrim absolute inset-0 bg-ink/20' onClick={onClose} />
      <div
        className={`box-sheet absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col rounded-t-[24px] bg-surface shadow-2xl md:inset-y-3 md:right-3 md:left-auto md:max-h-none md:rounded-[24px] ${props.wide ? 'md:w-[520px]' : 'md:w-[460px]'}`}
      >
        <div className='flex items-center gap-2 px-4 pt-3 pb-1'>
          <span className='mx-auto h-1 w-9 rounded-full bg-neutral-200 md:hidden' aria-hidden />
          <button type='button' aria-label={t('Close')} onClick={onClose} className='absolute top-3 right-3 z-10 rounded-full p-1.5 text-neutral-500 hover:bg-ink/[0.05]'>
            <X size={16} />
          </button>
        </div>
        <div className='min-h-0 flex-1 overflow-y-auto pt-2 pb-[env(safe-area-inset-bottom)]'>{props.children}</div>
      </div>
    </div>,
    document.body
  )
}
