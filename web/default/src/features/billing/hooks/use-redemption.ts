import { useQueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { useState, useCallback } from 'react'
import { toast } from 'sonner'

import { refreshSelfSession } from '@/lib/api'
import { formatQuota } from '@/lib/format'

import { redeemTopupCode } from '../api'

// ============================================================================
// Redemption Hook
// ============================================================================

export function useRedemption() {
  const queryClient = useQueryClient()
  const [redeeming, setRedeeming] = useState(false)

  const redeemCode = useCallback(
    async (code: string): Promise<boolean> => {
      if (!code || code.trim() === '') {
        toast.error(i18next.t('Please enter a redemption code'))
        return false
      }

      try {
        setRedeeming(true)
        const response = await redeemTopupCode({ key: code })

        if (response.success && response.data) {
          const quotaAdded = response.data
          toast.success(
            i18next.t('Redemption successful! Added: {{quota}}', {
              quota: formatQuota(quotaAdded),
            })
          )
          await refreshSelfSession(queryClient)
          return true
        }

        toast.error(response.message || i18next.t('Redemption failed'))
        return false
      } catch {
        toast.error(i18next.t('Redemption failed'))
        return false
      } finally {
        setRedeeming(false)
      }
    },
    [queryClient]
  )

  return {
    redeeming,
    redeemCode,
  }
}
