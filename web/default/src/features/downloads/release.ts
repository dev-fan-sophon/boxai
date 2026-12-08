import { t } from 'i18next'

import type { AppDownload, AppPlatform, AppRelease } from './types'

export async function fetchAppRelease(
  manifestUrl: string
): Promise<AppRelease> {
  const response = await fetch(manifestUrl, { cache: 'no-cache' })
  if (!response.ok) {
    throw new Error(`release manifest responded ${response.status}`)
  }
  return (await response.json()) as AppRelease
}

export function detectPlatform(): AppPlatform | null {
  if (typeof navigator === 'undefined') return null
  const signature = `${navigator.platform} ${navigator.userAgent}`.toLowerCase()
  if (signature.includes('mac')) return 'macos'
  if (signature.includes('win')) return 'windows'
  if (signature.includes('linux') || signature.includes('android')) {
    return 'linux'
  }
  return null
}

/**
 * The installer to offer first: the visitor's own platform when we ship one, otherwise the
 * first entry so the page always has something to hand out.
 */
export function primaryDownload(
  downloads: AppDownload[],
  platform: AppPlatform | null
): AppDownload | undefined {
  const preferred = downloads.find(
    (download) => download.platform === platform && download.kind !== 'msi'
  )
  return preferred ?? downloads.find((download) => download.kind !== 'msi')
}

/**
 * How one installer is named in the platform picker, e.g. "macOS · Apple Silicon". The
 * variant comes from the manifest's own `arch`/`kind` rather than an assumption, so an
 * Intel or ARM Windows build describes itself correctly the day it ships.
 */
export function downloadLabel(download: AppDownload): string {
  const platform = download.platform === 'macos' ? t('macOS') : t('Windows')
  const arch = download.arch.toLowerCase()

  if (download.kind === 'msi') return `${platform} · ${t('MSI installer')}`
  if (arch === 'arm64' || arch === 'aarch64') {
    return download.platform === 'macos'
      ? `${platform} · ${t('Apple Silicon')}`
      : `${platform} · ${t('ARM64')}`
  }
  if (arch === 'x64' || arch === 'x86_64' || arch === 'amd64') {
    return download.platform === 'macos'
      ? `${platform} · ${t('Intel')}`
      : `${platform} · ${t('64-bit')}`
  }
  return download.arch ? `${platform} · ${download.arch}` : platform
}

export function formatSize(bytes: number): string {
  const megabytes = bytes / 1024 / 1024
  if (megabytes >= 1024) return `${(megabytes / 1024).toFixed(1)} GB`
  return `${Math.round(megabytes)} MB`
}
