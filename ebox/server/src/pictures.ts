import sharp from 'sharp'

/** What Ebox does to pictures itself, exactly, because a model would redraw them: placing the logo and cutting an ID photo to size. */

export const LOGO_PLACES = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type LogoPlace = (typeof LOGO_PLACES)[number]

/** The share of sharp edges a patch may have and still count as empty: gradients stay under it, a line of text does not. */
const CALM = 0.025

/** How much of a patch is sharp edges, from 0 for an empty background. */
async function detail(picture: Uint8Array, patch: { left: number; top: number; width: number; height: number }): Promise<number> {
  const cut = await sharp(picture).extract(patch).png().toBuffer()
  const { data, info } = await sharp(cut).resize({ width: 200 }).greyscale().raw().toBuffer({ resolveWithObject: true })
  let edges = 0
  for (let y = 1; y < info.height; y++) {
    for (let x = 1; x < info.width; x++) {
      const at = (y * info.width + x) * info.channels
      if (Math.abs(data[at]! - data[at - info.channels]!) + Math.abs(data[at]! - data[at - info.width * info.channels]!) > 40) edges++
    }
  }
  return edges / ((info.width - 1) * (info.height - 1))
}

/**
 * The real logo, untouched, on a white plate in a corner of the picture. The image model does not
 * always leave the corner empty, so the logo goes to an empty one, the asked one first; when
 * something is drawn in all four, it goes on a white band above the picture and covers nothing.
 */
export async function placeLogo(picture: Uint8Array, logo: Uint8Array, asked: LogoPlace = 'top-left'): Promise<{ picture: Buffer; place: LogoPlace | 'above' }> {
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
  const corner = (place: LogoPlace) => ({ left: place.endsWith('left') ? margin : width - margin - w, top: place.startsWith('top') ? margin : height - margin - h })
  for (const place of [asked, ...LOGO_PLACES.filter((other) => other !== asked)]) {
    const { left, top } = corner(place)
    if ((await detail(picture, { left, top, width: w, height: h })) > CALM) continue
    const layers = [
      { input: plate, left, top },
      { input: fitted.data, left: left + pad, top: top + pad },
    ]
    return { picture: await base.composite(layers).png().toBuffer(), place }
  }
  const band = await base.extend({ top: h + pad, background: '#fff' }).composite([{ input: fitted.data, left: corner(asked).left + pad, top: Math.round(pad * 1.5) }]).png().toBuffer()
  return { picture: band, place: 'above' }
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
