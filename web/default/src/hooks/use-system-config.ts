import { useEffect } from 'react'

import { useStatus } from '@/hooks/use-status'
import { DEFAULT_LOGO } from '@/lib/constants'
import { applyFaviconToDom, applyPrimaryColorToDom } from '@/lib/dom-utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

// Preload image and return cleanup function
function preloadImage(
  src: string,
  onLoad: () => void,
  onError: () => void
): () => void {
  const img = new Image()
  img.addEventListener('load', onLoad)
  img.addEventListener('error', onError)
  img.src = src

  return () => {
    img.removeEventListener('load', onLoad)
    img.removeEventListener('error', onError)
  }
}

/**
 * System configuration (branding, currency) derived from `/api/status`, with
 * logo preloading. Subscribing also keeps the status query loaded.
 *
 * @example
 * const { systemName, logo, loading } = useSystemConfig()
 */
export function useSystemConfig() {
  const { loading } = useStatus()
  const { config, loadedLogoUrl, setLoadedLogoUrl } = useSystemConfigStore()

  // Apply branding to the DOM when config changes.
  // Document title is owned by usePageSeo / applySeo so route-specific titles are not clobbered.
  useEffect(() => {
    applyPrimaryColorToDom(config.primaryColor, config.primaryColorDark)
    const favicon = config.faviconUrl || config.logo
    if (favicon && (config.faviconUrl || config.logo === loadedLogoUrl)) {
      applyFaviconToDom(favicon)
    }
  }, [
    config.faviconUrl,
    config.logo,
    config.primaryColor,
    config.primaryColorDark,
    loadedLogoUrl,
  ])

  useEffect(() => {
    const { logo } = config

    // Skip if logo is already loaded
    if (!logo || logo === loadedLogoUrl) return

    // Preload new logo
    return preloadImage(
      logo,
      () => {
        setLoadedLogoUrl(logo)
        if (!config.faviconUrl) applyFaviconToDom(logo)
      },
      () => {
        if (logo !== DEFAULT_LOGO) {
          // eslint-disable-next-line no-console
          console.error('Failed to load logo:', logo)
        }
        // Mark as loaded even on error to prevent infinite retry
        setLoadedLogoUrl(logo)
      }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.logo, config.faviconUrl, loadedLogoUrl, setLoadedLogoUrl])

  return {
    ...config,
    loading,
    logoLoaded: config.logo === loadedLogoUrl && !!loadedLogoUrl,
  }
}
