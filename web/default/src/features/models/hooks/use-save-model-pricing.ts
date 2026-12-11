import { useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { t } from 'i18next'
import { useState } from 'react'

import { updateModelPricing } from '../api'
import { modelsQueryKeys } from '../lib'
import type { ModelPricingRequest } from '../types'

/**
 * Saves a model's price and official price override together, as the pricing
 * endpoint requires. Returns the server's error message instead of toasting
 * it, so forms can show it inline.
 */
export function useSaveModelPricing(modelId: number) {
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)

  const save = async (body: ModelPricingRequest): Promise<string | null> => {
    setSaving(true)
    try {
      const response = await updateModelPricing(modelId, body)
      if (!response.success) {
        return response.message || t('Request failed')
      }
      await queryClient.invalidateQueries({ queryKey: modelsQueryKeys.all })
      return null
    } catch (error: unknown) {
      if (isAxiosError<{ message?: string }>(error)) {
        return error.response?.data?.message || error.message
      }
      return error instanceof Error ? error.message : t('Request failed')
    } finally {
      setSaving(false)
    }
  }

  return { save, saving }
}
