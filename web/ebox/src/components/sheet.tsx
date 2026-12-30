import { X } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PointerEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { MOTION } from '../motion'

/**
 * A panel over the page: from the right on a desk, from the bottom on a phone,
 * where it fills most of the screen. Escape, the scrim, or the close button
 * slide it out before it unmounts; on a phone it also follows a finger pulling
 * it down by its top. It renders on the body: a block that rises into place
 * has a transform, which would otherwise pin a fixed panel inside that block.
 */
export function Sheet(props: { label: string; onClose: () => void; children: ReactNode; wide?: boolean; /** Room for a document beside its details. */ full?: boolean }) {
  const { t } = useTranslation()
  const { onClose } = props
  const panel = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const drag = useRef<{ y: number; time: number; dy: number } | null>(null)

  const close = useCallback(() => {
    if (closing) return
    setClosing(true)
    const node = panel.current
    if (node) node.style.transform = ''
    // The exit lasts MOTION.sheetExit; a missed transitionend (reduced motion, hidden tab) still closes.
    window.setTimeout(onClose, document.documentElement.dataset.motion === 'reduce' ? 0 : MOTION.sheetExit * 1000)
  }, [closing, onClose])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A panel opened from another one closes first.
      if (event.key === 'Escape' && [...document.querySelectorAll('.box-sheet')].at(-1) === panel.current) close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  const onDragStart = (event: PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia('(min-width: 768px)').matches || (event.target as HTMLElement).closest('button')) return
    drag.current = { y: event.clientY, time: event.timeStamp, dy: 0 }
    event.currentTarget.setPointerCapture(event.pointerId)
    panel.current?.setAttribute('data-dragging', '')
  }
  const onDragMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !panel.current) return
    const dy = event.clientY - drag.current.y
    // Pulling up resists, so the sheet never lifts past its top.
    drag.current.dy = dy > 0 ? dy : dy / 6
    panel.current.style.transform = `translateY(${drag.current.dy}px)`
  }
  const onDragEnd = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    drag.current = null
    const node = panel.current
    if (!state || !node) return
    node.removeAttribute('data-dragging')
    const velocity = state.dy / Math.max(1, event.timeStamp - state.time)
    if (state.dy > 120 || velocity > 0.5) return close()
    node.style.transform = ''
  }

  return createPortal(
    <div className='fixed inset-0 z-50' role='dialog' aria-modal aria-label={props.label}>
      <button type='button' aria-label={t('Close')} data-closing={closing || undefined} className='box-scrim absolute inset-0 bg-ink/20' onClick={close} />
      <div
        ref={panel}
        data-closing={closing || undefined}
        className={`box-sheet absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col rounded-t-[24px] bg-surface shadow-2xl md:inset-y-3 md:right-3 md:left-auto md:max-h-none md:rounded-[24px] ${props.full ? 'md:w-[min(1120px,calc(100vw-1.5rem))]' : props.wide ? 'md:w-[520px]' : 'md:w-[460px]'}`}
      >
        <div
          className='flex touch-none items-center gap-2 px-4 pt-3 pb-1 max-md:cursor-grab max-md:pb-3 md:touch-auto'
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <span className='mx-auto h-1 w-9 rounded-full bg-neutral-200 md:hidden' aria-hidden />
          <button type='button' aria-label={t('Close')} onClick={close} className='absolute top-3 right-3 z-10 rounded-full p-1.5 text-neutral-500 transition-transform active:scale-90 [@media(hover:hover)]:hover:bg-ink/[0.05]'>
            <X size={16} />
          </button>
        </div>
        <div className='min-h-0 flex-1 overflow-y-auto pt-2 pb-[env(safe-area-inset-bottom)]'>{props.children}</div>
      </div>
    </div>,
    document.body
  )
}
