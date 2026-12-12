import type { Settings, Theme } from './api'

/**
 * How Ebox looks on this device: light or dark (or the system's), compact
 * spacing, and less motion. The account keeps the choice; this device keeps
 * a copy so the first paint is already right.
 */

type Look = Pick<Settings, 'theme' | 'compact' | 'reduce_motion'>
const KEY = 'ebox-look'
const system = window.matchMedia('(prefers-color-scheme: dark)')
let look: Look = (() => {
  try {
    return { theme: 'system', compact: false, reduce_motion: false, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Look>) }
  } catch {
    return { theme: 'system', compact: false, reduce_motion: false }
  }
})()

export function resolvedTheme(theme: Theme = look.theme): 'light' | 'dark' {
  if (theme === 'system') return system.matches ? 'dark' : 'light'
  return theme
}

function paint(): void {
  const root = document.documentElement
  const dark = resolvedTheme() === 'dark'
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.density = look.compact ? 'compact' : 'comfortable'
  root.dataset.motion = look.reduce_motion ? 'reduce' : 'full'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0e0e10' : '#f4f4f6')
}

export function applyLook(next: Partial<Look>): void {
  look = { ...look, ...next }
  localStorage.setItem(KEY, JSON.stringify(look))
  paint()
}

system.addEventListener('change', () => {
  if (look.theme === 'system') paint()
})
paint()
