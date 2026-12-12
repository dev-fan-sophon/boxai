import { motion, useIsPresent } from 'motion/react'
import type { ReactNode } from 'react'

export const reduced = () =>
  typeof window !== 'undefined' && (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')

/** Keep a departing row visible but never let it open a deleted task or file. */
export function TrackerRow({ children, className, index = 0, as = 'li' }: { children: ReactNode; className?: string; index?: number; as?: 'li' | 'div' }) {
  const Row = motion[as]
  const present = useIsPresent()
  const quiet = reduced()
  return (
    <Row
      className={className}
      inert={!present}
      layout={quiet ? false : 'position'}
      initial={quiet ? false : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0, transition: { delay: quiet ? 0 : Math.min(index, 8) * 0.03, duration: quiet ? 0 : 0.2 } }}
      exit={{ opacity: 0, y: quiet ? 0 : -6 }}
      transition={{ duration: quiet ? 0 : 0.16, ease: [0.23, 1, 0.32, 1] }}
    >
      {children}
    </Row>
  )
}
