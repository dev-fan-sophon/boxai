import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'

import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

type Theme = 'dark' | 'light' | 'system'
type ResolvedTheme = Exclude<Theme, 'system'>

const DEFAULT_THEME = 'system'
const THEME_COOKIE_NAME = 'vite-ui-theme'
const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 // 1 year
const THEMES = new Set<Theme>(['dark', 'light', 'system'])

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
}

type ThemeProviderState = {
  defaultTheme: Theme
  resolvedTheme: ResolvedTheme
  theme: Theme
  themeOverride: ResolvedTheme | null
  setTheme: (theme: Theme) => void
  setThemeOverride: (override: ResolvedTheme | null) => void
  resetTheme: () => void
}

const initialState: ThemeProviderState = {
  defaultTheme: DEFAULT_THEME,
  resolvedTheme: 'light',
  theme: DEFAULT_THEME,
  themeOverride: null,
  setTheme: () => null,
  setThemeOverride: () => null,
  resetTheme: () => null,
}

const ThemeContext = createContext<ThemeProviderState>(initialState)

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

function resolveTheme(theme: Theme): ResolvedTheme {
  return theme === 'system' ? getSystemTheme() : theme
}

function getStoredTheme(storageKey: string, fallback: Theme): Theme {
  const storedTheme = getCookie(storageKey) as Theme | undefined
  return storedTheme && THEMES.has(storedTheme) ? storedTheme : fallback
}

/**
 * Apply resolved light/dark to <html> and color-scheme so:
 * - Tailwind `dark:` variants work (html.dark descendants)
 * - The `.dark` token block resolves
 * - Native form controls / scrollbars follow the same scheme
 */
function applyResolvedThemeToDom(resolved: ResolvedTheme) {
  const root = window.document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(resolved)
  root.style.colorScheme = resolved
  // Mirror class on body for selectors that assume .dark on body (legacy / third-party).
  document.body?.classList.remove('light', 'dark')
  document.body?.classList.add(resolved)
}

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_THEME,
  storageKey = THEME_COOKIE_NAME,
  ...props
}: ThemeProviderProps) {
  const [theme, _setTheme] = useState<Theme>(() =>
    getStoredTheme(storageKey, defaultTheme)
  )
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredTheme(storageKey, defaultTheme))
  )
  const [themeOverride, _setThemeOverride] = useState<ResolvedTheme | null>(
    null
  )

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')

    const sync = () => {
      const next = theme === 'system' ? getSystemTheme() : theme
      setResolvedTheme(next)
    }

    sync()

    // Only track OS changes while preference is "system".
    if (theme !== 'system') {
      return
    }

    // Safari < 14 uses addListener/removeListener.
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', sync)
      return () => mediaQuery.removeEventListener('change', sync)
    }

    mediaQuery.addListener(sync)
    return () => mediaQuery.removeListener(sync)
  }, [theme])

  const effectiveResolvedTheme = themeOverride ?? resolvedTheme

  // Brand token preset is applied asynchronously after status loads. Re-apply
  // theme classes after body mounts / when children re-render the body attrs
  // so html.dark brand dark tokens take effect immediately.
  // Layout effect: a page that overrides the theme (the dark Studio) must not
  // paint one frame in the previous theme first.
  useLayoutEffect(() => {
    applyResolvedThemeToDom(effectiveResolvedTheme)
  }, [effectiveResolvedTheme])

  const setTheme = useCallback(
    (next: Theme) => {
      setCookie(storageKey, next, THEME_COOKIE_MAX_AGE)
      _setTheme(next)
    },
    [storageKey]
  )

  const setThemeOverride = useCallback((override: ResolvedTheme | null) => {
    _setThemeOverride(override)
  }, [])

  const resetTheme = useCallback(() => {
    removeCookie(storageKey)
    _setTheme(defaultTheme)
  }, [defaultTheme, storageKey])

  const contextValue = useMemo(
    () => ({
      defaultTheme,
      resolvedTheme: effectiveResolvedTheme,
      resetTheme,
      setThemeOverride,
      theme,
      themeOverride,
      setTheme,
    }),
    [
      defaultTheme,
      effectiveResolvedTheme,
      resetTheme,
      setThemeOverride,
      theme,
      themeOverride,
      setTheme,
    ]
  )

  return (
    <ThemeContext value={contextValue} {...props}>
      {children}
    </ThemeContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => {
  const context = useContext(ThemeContext)

  if (!context) throw new Error('useTheme must be used within a ThemeProvider')

  return context
}
