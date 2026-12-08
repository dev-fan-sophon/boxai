/**
 * Expected generation time per model, learned from this browser's recent
 * runs: the median of the last few successful durations. Pending tiles use it
 * to show how long a job has left.
 */
const STORAGE_KEY = 'boxai.studio.generation-durations'
const MAX_SAMPLES = 8

function readSamples(): Record<string, number[]> {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? '{}'
    )
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, number[]>)
      : {}
  } catch {
    return {}
  }
}

export function recordGenerationDuration(model: string, ms: number) {
  if (!model || !Number.isFinite(ms) || ms <= 0) return
  const samples = readSamples()
  samples[model] = [...(samples[model] ?? []), Math.round(ms)].slice(
    -MAX_SAMPLES
  )
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(samples))
  } catch {
    // Storage full or blocked: the estimate is a convenience only.
  }
}

export function estimateGenerationMs(model: string): number | undefined {
  const values = (readSamples()[model] ?? []).filter(
    (value) => Number.isFinite(value) && value > 0
  )
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
