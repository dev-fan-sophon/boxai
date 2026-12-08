import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// `transition-ui` is the project's own transition-property utility (defined in
// `src/styles/index.css`) — the whitelist we use instead of `transition-all`.
// Registering it in the `transition` group lets a later `transition-none` or
// `transition-colors` from a `className` prop override it as callers expect.
//
// The type-scale steps added in `src/styles/theme.css` (`text-4xs` … `text-md`)
// must be registered as font sizes too: tailwind-merge only knows Tailwind's
// default size names, classifies any other `text-*` as a color, and would
// silently drop `text-2xs` when it meets `text-muted-foreground` in one call.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: { transition: ['transition-ui'] },
    theme: { text: ['4xs', '3xs', '2xs', 'ui', 'md'] },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Generates page numbers for pagination with ellipsis
 * @param currentPage - Current page number (1-based)
 * @param totalPages - Total number of pages
 * @returns Array of page numbers and ellipsis strings
 *
 * Examples:
 * - Small dataset (≤4 pages): [1, 2, 3, 4]
 * - Near beginning: [1, 2, '...', 10]
 * - In middle: [1, '...', 5, '...', 10]
 * - Near end: [1, '...', 9, 10]
 */
export function getPageNumbers(currentPage: number, totalPages: number) {
  const maxVisiblePages = 4
  const rangeWithDots = []

  if (totalPages <= maxVisiblePages) {
    for (let i = 1; i <= totalPages; i++) {
      rangeWithDots.push(i)
    }
  } else {
    rangeWithDots.push(1)

    if (currentPage <= 2) {
      rangeWithDots.push(2)
      rangeWithDots.push('...', totalPages)
    } else if (currentPage >= totalPages - 1) {
      rangeWithDots.push('...')
      rangeWithDots.push(totalPages - 1, totalPages)
    } else {
      rangeWithDots.push('...')
      rangeWithDots.push(currentPage)
      rangeWithDots.push('...', totalPages)
    }
  }

  return rangeWithDots
}

/**
 * Truncate text to a maximum length with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
  if (!text || text.length <= maxLength) return text
  return `${text.slice(0, maxLength)}...`
}
