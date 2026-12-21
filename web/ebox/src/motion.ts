import type { Transition } from 'motion/react'

/**
 * The motion scale from motion.css, in seconds, for the motion library.
 * Components pick a value by what the motion does: a row leaving takes
 * MOTION.listExit, a sheet opening MOTION.sheetEnter. Keep in step with
 * motion.css.
 */
export const MOTION = {
  hoverIn: 0.12,
  hoverOut: 0.2,
  press: 0.08,
  release: 0.15,
  overlayEnter: 0.25,
  overlayExit: 0.15,
  sheetEnter: 0.4,
  sheetExit: 0.25,
  toastEnter: 0.35,
  toastExit: 0.25,
  swap: 0.15,
  swapIcon: 0.25,
  slide: 0.25,
  collapse: 0.25,
  chart: 0.4,
  reveal: 0.4,
  listEnter: 0.25,
  listExit: 0.15,
  listCollapse: 0.2,
  stagger: 0.04,
  emphasis: 0.5,
} as const

export const EASE = {
  /** Anything that moves: surfaces, rows, charts, position changes. */
  smooth: [0.22, 1, 0.36, 1] as const,
  /** Cross-fades and swaps. */
  swap: 'easeInOut' as const,
  /** Entrances that land, such as a dot or a check; never an exit. */
  pop: [0.34, 1.36, 0.64, 1] as const,
  /** A sheet released by a finger. */
  drawer: [0.32, 0.72, 0, 1] as const,
}

/** Travel for rows, labels, and helper text; blocks of a page travel DISTANCE.base. */
export const DISTANCE = { enter: 4, base: 8, medium: 12 } as const

/** Pre-scale a surface starts from and settles back to 1 from. */
export const SCALE = { dialog: 0.96, dropdown: 0.97, tooltip: 0.98 } as const

/** Whether the person asked for less motion, in the system or in Ebox's settings. */
export const reduced = () =>
  typeof window !== 'undefined' && (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')

/** The delay of the index-th item in a staggered group: 40ms apart, never more than seven steps, so the last is within 300ms. */
export const stagger = (index: number, step: number = MOTION.stagger) => Math.min(Math.max(index, 0), 7) * step

/**
 * A transition on the scale. Under reduced motion it stays a short fade, so a
 * change still reads; callers drop travel, scale, and blur themselves.
 */
export const ease = (duration: number, quiet = reduced(), curve: Transition['ease'] = EASE.smooth): Transition =>
  quiet ? { duration: Math.min(duration, MOTION.swap), ease: EASE.swap } : { duration, ease: curve }
