/** Each person keeps one color for their name everywhere, picked from their user ID. */
const PALETTE = ['#d9480f', '#2b8a3e', '#7048e8', '#c2255c', '#1971c2', '#e67700', '#0c8599', '#5f3dc4']

export function nameColor(userId: number): string {
  return PALETTE[Math.abs(Math.imul(userId, 2654435761) >>> 0) % PALETTE.length]
}
