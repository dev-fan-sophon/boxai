import sharp from 'sharp'

/** What Ebox does to pictures itself, exactly, because a model would redraw them: placing the logo and cutting an ID photo to size. */

export const LOGO_PLACES = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type LogoPlace = (typeof LOGO_PLACES)[number]

/** The real logo, untouched, on a white plate in a corner of the picture. */
export async function placeLogo(picture: Uint8Array, logo: Uint8Array, place: LogoPlace = 'top-left'): Promise<Buffer> {
  const base = sharp(picture)
  const { width = 1024, height = 1024 } = await base.metadata()
  const short = Math.min(width, height)
  const pad = Math.round(short * 0.018)
  // Many logo files carry an empty border; a coloured edge is part of the mark and stays.
  const [r, g, b, alpha] = await sharp(logo).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
  const empty = alpha! < 10 || Math.min(r!, g!, b!) > 245
  const mark = empty ? await sharp(logo).trim().toBuffer().catch(() => Buffer.from(logo)) : Buffer.from(logo)
  const fitted = await sharp(mark).resize({ width: Math.round(short * 0.26), height: Math.round(short * 0.11), fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
  const [w, h] = [fitted.info.width + pad * 2, fitted.info.height + pad * 2]
  const plate = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${pad}" fill="#fff"/></svg>`)
  const margin = Math.round(short * 0.035)
  const left = place.endsWith('left') ? margin : width - margin - w
  const top = place.startsWith('top') ? margin : height - margin - h
  return base
    .composite([
      { input: plate, left, top },
      { input: fitted.data, left: left + pad, top: top + pad },
    ])
    .png()
    .toBuffer()
}

/** Printed sizes in centimetres, as Vietnamese offices and consulates ask for them. */
export const ID_SIZES = { '3x4': [3, 4], '4x6': [4, 6], '3.5x4.5': [3.5, 4.5], '5x5': [5, 5] } as const
export type IdSize = keyof typeof ID_SIZES
const DPI = 600

/** Cuts a portrait to a printed size at 600 dpi, keeping the head: it sits in the upper part of the frame. */
export async function cutIdPhoto(picture: Uint8Array, size: IdSize): Promise<Buffer> {
  const [width, height] = ID_SIZES[size].map((cm) => Math.round((cm / 2.54) * DPI)) as [number, number]
  return sharp(picture).rotate().resize(width, height, { fit: 'cover', position: 'top' }).withMetadata({ density: DPI }).jpeg({ quality: 95 }).toBuffer()
}

/** A small preview for a template's card. */
export const thumbnail = (picture: Uint8Array): Promise<Buffer> => sharp(picture).rotate().resize(480, 600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
