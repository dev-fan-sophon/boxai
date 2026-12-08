// Bump to clear UI state that browsers saved under an older frontend.
const FRONTEND_CACHE_VERSION = 'default-v2'
const FRONTEND_CACHE_VERSION_KEY = 'boxai:default:cache-version'
const LEGACY_FRONTEND_CACHE_VERSION_KEY = 'newapi:default:cache-version'
const PRESERVED_LOCAL_STORAGE_KEYS = new Set([
  FRONTEND_CACHE_VERSION_KEY,
  'user',
  'aff',
  'oauth:binding:result',
])
// Superseded copies: the user id lives in 'user' and branding in 'status'.
const RETIRED_LOCAL_STORAGE_KEYS = ['uid', 'system-config-storage']

export function initializeFrontendCache(): void {
  if (typeof window === 'undefined') return

  try {
    RETIRED_LOCAL_STORAGE_KEYS.forEach((key) =>
      window.localStorage.removeItem(key)
    )
    const currentVersion = window.localStorage.getItem(
      FRONTEND_CACHE_VERSION_KEY
    )
    if (currentVersion === FRONTEND_CACHE_VERSION) return

    const legacyVersion = window.localStorage.getItem(
      LEGACY_FRONTEND_CACHE_VERSION_KEY
    )
    if (legacyVersion === FRONTEND_CACHE_VERSION) {
      window.localStorage.removeItem(LEGACY_FRONTEND_CACHE_VERSION_KEY)
      window.localStorage.setItem(
        FRONTEND_CACHE_VERSION_KEY,
        FRONTEND_CACHE_VERSION
      )
      return
    }

    clearLocalUiCache()
    window.localStorage.setItem(
      FRONTEND_CACHE_VERSION_KEY,
      FRONTEND_CACHE_VERSION
    )
  } catch {
    // Storage can be unavailable in private mode; the app should still boot.
  }
}

// Keeps the signed-in user; everything else the UI saved is dropped.
export function clearLocalUiCache(): void {
  const keysToRemove: string[] = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (key && !PRESERVED_LOCAL_STORAGE_KEYS.has(key)) {
      keysToRemove.push(key)
    }
  }

  keysToRemove.forEach((key) => window.localStorage.removeItem(key))
}
