export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result ?? '')))
    reader.addEventListener('error', () =>
      reject(new Error('Could not read media blob'))
    )
    reader.readAsDataURL(blob)
  })
}

export type ProbedMediaMetadata = {
  width?: number
  height?: number
  duration?: number
}

/**
 * Extracts width, height, or duration from an image/video/audio File using
 * browser media elements. Fails soft to `{}` in SSR or undecodable files.
 */
export async function probeMediaMetadata(
  file: File,
  kind?: string
): Promise<ProbedMediaMetadata> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {}
  }
  let detectedKind = kind
  if (!detectedKind) {
    if (file.type.startsWith('video/')) detectedKind = 'video'
    else if (file.type.startsWith('audio/')) detectedKind = 'audio'
    else detectedKind = 'image'
  }
  if (detectedKind === 'document') return {}

  const objectUrl = URL.createObjectURL(file)
  try {
    if (detectedKind === 'image') {
      if (typeof Image === 'undefined') return {}
      return await new Promise<ProbedMediaMetadata>((resolve) => {
        const img = new Image()
        img.addEventListener(
          'load',
          () =>
            resolve({
              width: img.naturalWidth > 0 ? img.naturalWidth : undefined,
              height: img.naturalHeight > 0 ? img.naturalHeight : undefined,
            }),
          { once: true }
        )
        img.addEventListener('error', () => resolve({}), { once: true })
        img.src = objectUrl
      })
    }
    if (typeof document === 'undefined') return {}
    const tag = detectedKind === 'video' ? 'video' : 'audio'
    return await new Promise<ProbedMediaMetadata>((resolve) => {
      const el = document.createElement(tag)
      el.preload = 'metadata'
      const finish = (meta: ProbedMediaMetadata) => {
        el.removeAttribute('src')
        resolve(meta)
      }
      el.addEventListener(
        'loadedmetadata',
        () => {
          const duration =
            Number.isFinite(el.duration) && el.duration > 0
              ? Math.round(el.duration * 100) / 100
              : undefined
          if (tag === 'video') {
            const videoEl = el as HTMLVideoElement
            finish({
              width: videoEl.videoWidth > 0 ? videoEl.videoWidth : undefined,
              height: videoEl.videoHeight > 0 ? videoEl.videoHeight : undefined,
              duration,
            })
            return
          }
          finish({ duration })
        },
        { once: true }
      )
      el.addEventListener('error', () => finish({}), { once: true })
      el.src = objectUrl
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
