import { getCommonHeaders } from '@/lib/api'

import {
  importPlaygroundAsset,
  type PlaygroundAsset,
  uploadPlaygroundAsset,
} from '../api'

type DownloadableMediaKind = 'image' | 'video' | 'audio'

const SAME_ORIGIN_DOWNLOADABLE =
  /^(?:\/api\/playground\/assets\/\d+\/content|\/v1\/videos\/[^/?#]+\/content)$/

const EXTENSIONS: Record<string, string> = {
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/m4a': 'm4a',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

const DEFAULT_EXTENSIONS: Record<DownloadableMediaKind, string> = {
  audio: 'mp3',
  image: 'png',
  video: 'mp4',
}

export function generatedMediaExtension(
  mimeType: string,
  kind: DownloadableMediaKind
): string {
  const normalizedMime = mimeType.split(';', 1)[0].toLowerCase()
  return EXTENSIONS[normalizedMime] ?? DEFAULT_EXTENSIONS[kind]
}

function withDownloadParam(url: string): string {
  return url.includes('?') ? `${url}&download=1` : `${url}?download=1`
}

function mediaFetchHeaders(url: URL): HeadersInit | undefined {
  // Same-origin private streams may still sit behind UserAuth on other
  // endpoints; attach BoxAI-User / New-Api-User when available. Session cookie alone is
  // enough for /assets/:id/content (UserSessionAuth).
  if (
    url.origin !== window.location.origin ||
    (!SAME_ORIGIN_DOWNLOADABLE.test(url.pathname) &&
      !url.pathname.startsWith('/api/'))
  ) {
    return undefined
  }
  const headers = getCommonHeaders()
  delete headers['Content-Type']
  return headers
}

export async function fetchGeneratedMedia(sourceUrl: string): Promise<Blob> {
  const url = new URL(sourceUrl, window.location.href)
  const sameOrigin = url.origin === window.location.origin
  let fetchUrl = sourceUrl
  // Force attachment stream on same-origin media endpoints so browsers get a
  // CORS-readable body (no cross-origin R2 redirect).
  if (sameOrigin && SAME_ORIGIN_DOWNLOADABLE.test(url.pathname)) {
    fetchUrl = withDownloadParam(sourceUrl)
  }
  const response = await fetch(fetchUrl, {
    credentials: sameOrigin ? 'same-origin' : 'omit',
    headers: mediaFetchHeaders(url),
    // Do not forward app-specific headers through a cross-origin redirect.
    redirect: sameOrigin ? 'error' : 'follow',
  })
  if (!response.ok) {
    throw new Error(`Media download failed (${response.status})`)
  }
  return response.blob()
}

export function generatedMediaProxyUrl(
  sourceUrl: string,
  kind: DownloadableMediaKind
): string {
  return `/api/playground/media-proxy?url=${encodeURIComponent(sourceUrl)}&kind=${kind}`
}

/** Retry remote image loads once through the storage-free session proxy. */
export function retryGeneratedImage(image: HTMLImageElement): void {
  const source = image.getAttribute('src') ?? ''
  if (!/^https?:\/\//i.test(source)) return
  if (new URL(source).origin === window.location.origin) return
  image.src = generatedMediaProxyUrl(source, 'image')
}

export async function persistGeneratedMediaAsset(
  sourceUrl: string,
  filename: string,
  kind: DownloadableMediaKind
): Promise<PlaygroundAsset> {
  try {
    const blob = await fetchGeneratedMedia(sourceUrl)
    // Awaited so an upload failure reaches the server-side import fallback.
    return await uploadPlaygroundAsset(
      new File([blob], filename, { type: blob.type }),
      kind
    )
  } catch (error) {
    if (!/^https?:\/\//i.test(sourceUrl)) throw error
    return importPlaygroundAsset(sourceUrl, kind)
  }
}

export async function downloadGeneratedMedia(
  sourceUrl: string,
  baseFilename: string,
  kind: DownloadableMediaKind
): Promise<void> {
  let blob: Blob
  try {
    blob = await fetchGeneratedMedia(sourceUrl)
  } catch (error) {
    // Provider CORS failures use a storage-free server-side stream.
    if (!/^https?:\/\//i.test(sourceUrl)) throw error
    blob = await fetchGeneratedMedia(generatedMediaProxyUrl(sourceUrl, kind))
  }

  saveBlob(blob, withExtension(baseFilename, blob.type, kind))
}

function withExtension(
  baseFilename: string,
  mimeType: string,
  kind: DownloadableMediaKind
): string {
  const extension = generatedMediaExtension(mimeType, kind)
  return baseFilename.endsWith(`.${extension}`)
    ? baseFilename
    : `${baseFilename}.${extension}`
}

function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}

/**
 * Saves a whole batch as one ZIP. Items that cannot be fetched are skipped;
 * the returned count tells the caller how many made it into the archive.
 */
export async function downloadGeneratedMediaZip(
  items: Array<{ url: string; filename: string; kind: DownloadableMediaKind }>,
  zipName: string
): Promise<number> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  let added = 0
  for (const item of items) {
    try {
      let blob: Blob
      try {
        blob = await fetchGeneratedMedia(item.url)
      } catch (error) {
        if (!/^https?:\/\//i.test(item.url)) throw error
        blob = await fetchGeneratedMedia(
          generatedMediaProxyUrl(item.url, item.kind)
        )
      }
      zip.file(withExtension(item.filename, blob.type, item.kind), blob)
      added += 1
    } catch {
      // Keep going: one expired URL should not sink the whole archive.
    }
  }
  if (added === 0) throw new Error('No media could be downloaded')
  const archive = await zip.generateAsync({ type: 'blob' })
  saveBlob(archive, zipName.endsWith('.zip') ? zipName : `${zipName}.zip`)
  return added
}
