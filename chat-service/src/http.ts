import type { Context } from 'hono'

/**
 * Response envelope parity with the gateway's common.ApiSuccess/ApiErrorMsg:
 * business failures are HTTP 200 with success=false, because that is what
 * every existing frontend call site expects.
 */

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

export function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export async function readJsonObject(
  c: Context
): Promise<Record<string, unknown> | null> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return null
  }
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null
}

export function parsePagination(
  pageRaw: string | undefined,
  pageSizeCandidates: Array<string | undefined>,
  defaultPageSize: number,
  maxPageSize: number
): { page: number; pageSize: number } {
  let page = Number.parseInt(pageRaw ?? '', 10)
  if (Number.isNaN(page) || page < 1) page = 1
  let pageSize = 0
  for (const raw of pageSizeCandidates) {
    const candidate = Number.parseInt(raw ?? '', 10)
    if (!Number.isNaN(candidate) && candidate > 0) {
      pageSize = candidate
      break
    }
  }
  if (pageSize <= 0) pageSize = defaultPageSize
  if (pageSize > maxPageSize) pageSize = maxPageSize
  return { page, pageSize }
}

export function ok(c: Context, data: unknown) {
  return c.json({ success: true, message: '', data })
}

export function fail(c: Context, message: string) {
  return c.json({ success: false, message })
}

export function truncateRunes(value: string, max: number): string {
  const runes = Array.from(value)
  return runes.length <= max ? value : runes.slice(0, max).join('')
}

export function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length <= maxBytes) return value
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let end = maxBytes; end > Math.max(0, maxBytes - 4); end -= 1) {
    try {
      return decoder.decode(bytes.subarray(0, end))
    } catch {
      // Try the previous UTF-8 boundary.
    }
  }
  return ''
}
