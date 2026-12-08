import { useEffect } from 'react'

import type { StudioFeedDensity } from '@/features/playground/lib/storage/store-migration'

type UseStudioShortcutsOptions = {
  enabled?: boolean
  onToggleModelPicker?: () => void
  onToggleInspector?: () => void
  onToggleProjects?: () => void
  onSetDensity?: (density: StudioFeedDensity) => void
  onEscape?: () => void
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  )
}

/**
 * Global keyboard shortcuts for the Studio workspace matching the left-rail
 * shortcuts cheat-sheet (`⌘/Ctrl+K`, `I`, `P`, `1/2/3`, `Esc`).
 */
export function useStudioShortcuts(options: UseStudioShortcutsOptions) {
  const {
    enabled = true,
    onToggleModelPicker,
    onToggleInspector,
    onToggleProjects,
    onSetDensity,
    onEscape,
  } = options

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return

      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'k'
      ) {
        if (!onToggleModelPicker) return
        event.preventDefault()
        onToggleModelPicker()
        return
      }

      if (event.key === 'Escape') {
        onEscape?.()
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target)) return

      const lower = event.key.toLowerCase()
      if (lower === 'i' && onToggleInspector) {
        event.preventDefault()
        onToggleInspector()
      } else if (lower === 'p' && onToggleProjects) {
        event.preventDefault()
        onToggleProjects()
      } else if (event.key === '1' && onSetDensity) {
        event.preventDefault()
        onSetDensity('compact')
      } else if (event.key === '2' && onSetDensity) {
        event.preventDefault()
        onSetDensity('comfortable')
      } else if (event.key === '3' && onSetDensity) {
        event.preventDefault()
        onSetDensity('large')
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    enabled,
    onEscape,
    onSetDensity,
    onToggleInspector,
    onToggleModelPicker,
    onToggleProjects,
  ])
}
