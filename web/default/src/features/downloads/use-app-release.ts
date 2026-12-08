import { useQuery } from '@tanstack/react-query'

import { useStatus } from '@/hooks/use-status'

import { fetchAppRelease } from './release'
import type { AppRelease } from './types'

export type ClientAppId = 'connect'

/** Where releases live when the deployment has not overridden the manifest URL. */
const DEFAULT_MANIFEST_URL: Record<ClientAppId, string> = {
  connect: 'https://dl.you-box.com/connect/releases.json',
}

export function connectReleaseDownloads(release: AppRelease): AppRelease {
  const expectedFilenames = new Set([
    `BoxAI-Connect-${release.version}-macos-arm64.dmg`,
    `BoxAI-Connect-${release.version}-windows-x64-setup.exe`,
  ])
  return {
    ...release,
    downloads: release.downloads.filter((download) =>
      expectedFilenames.has(download.filename)
    ),
  }
}

/**
 * The current release of a BoxAI client app, read straight from the manifest the
 * publish pipeline uploads to R2. Publishing a build therefore updates every
 * download surface without a backend deploy.
 */
export function useAppRelease(app: ClientAppId) {
  const { status } = useStatus()
  const manifestUrl =
    status?.connect_release_manifest_url?.trim() || DEFAULT_MANIFEST_URL[app]
  const fallbackUrl = status?.connect_download_url?.trim() || ''

  const query = useQuery({
    queryKey: ['app-release', app, manifestUrl],
    queryFn: async () => {
      const release = await fetchAppRelease(manifestUrl)
      return connectReleaseDownloads(release)
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })

  return {
    release: query.data,
    loading: query.isLoading,
    failed: query.isError,
    fallbackUrl,
  }
}
