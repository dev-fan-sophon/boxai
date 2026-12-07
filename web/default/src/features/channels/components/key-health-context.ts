import { createContext } from 'react'

import type { KeyHealthSummary } from '../types'

/** Alive/total key counts of the channels on the current page, by id. */
export const KeyHealthSummaryContext = createContext<
  Record<number, KeyHealthSummary>
>({})
