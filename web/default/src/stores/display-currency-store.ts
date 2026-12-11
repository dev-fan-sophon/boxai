import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** The currency a viewer reads every amount in. Payments are always in VND. */
export type DisplayCurrency = 'VND' | 'USD'

interface DisplayCurrencyState {
  currency: DisplayCurrency
  setCurrency: (currency: DisplayCurrency) => void
}

export const useDisplayCurrencyStore = create<DisplayCurrencyState>()(
  persist(
    (set) => ({
      currency: 'VND',
      setCurrency: (currency) => set({ currency }),
    }),
    { name: 'boxai-display-currency' }
  )
)
