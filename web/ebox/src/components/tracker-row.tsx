import { motion, useIsPresent } from 'motion/react'
import type { ReactNode } from 'react'

import { DISTANCE, EASE, MOTION, reduced, stagger } from '../motion'

export { reduced }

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
      // A row enters from its insertion point and leaves faster than it came (transitions.dev list rows).
      initial={quiet ? { opacity: 0 } : { opacity: 0, y: -DISTANCE.enter }}
      animate={{ opacity: 1, y: 0, transition: { delay: quiet ? 0 : stagger(index), duration: quiet ? MOTION.swap : MOTION.listEnter, ease: EASE.smooth } }}
      exit={{ opacity: 0, y: quiet ? 0 : -DISTANCE.enter, transition: { duration: MOTION.listExit, ease: EASE.smooth } }}
      transition={{ duration: quiet ? 0 : MOTION.listCollapse, ease: EASE.smooth }}
    >
      {children}
    </Row>
  )
}
