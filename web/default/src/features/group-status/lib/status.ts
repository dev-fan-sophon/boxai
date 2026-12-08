export function formatBucketRange(
  ts: number,
  bucketSeconds: number,
  locale?: string
): string {
  const start = new Date(ts * 1000)
  const end = new Date((ts + bucketSeconds) * 1000)
  const fmt = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return `${fmt.format(start)} – ${fmt.format(end)}`
}
