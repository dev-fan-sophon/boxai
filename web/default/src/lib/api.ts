import type { QueryClient } from '@tanstack/react-query'
import axios, { type AxiosRequestConfig } from 'axios'
import { t } from 'i18next'
import { toast } from 'sonner'

import { markErrorReported, showServerError } from '@/lib/toast'
import { type AuthUser, useAuthStore } from '@/stores/auth-store'

declare module 'axios' {
  export interface AxiosRequestConfig {
    skipBusinessError?: boolean
    skipErrorHandler?: boolean
    disableDuplicate?: boolean
  }
}

export type ApiRequestConfig = AxiosRequestConfig

// ============================================================================
// Axios Instance Configuration
// ============================================================================

// Base URL: empty string for same-origin API requests
const baseURL = ''

// Create axios instance with default config
export const api = axios.create({
  baseURL,
  withCredentials: true, // Include cookies in cross-origin requests
  headers: {
    'Cache-Control': 'no-store', // Prevent caching
  },
})

// ============================================================================
// Request Deduplication
// ============================================================================

// Deduplicate concurrent GET requests to the same URL
// Prevents multiple identical requests from being sent simultaneously
const inFlightGet = new Map<string, Promise<unknown>>()
const originalGet = api.get.bind(api)

api.get = ((url: string, config: ApiRequestConfig = {}) => {
  const disableDuplicate = config.disableDuplicate
  if (disableDuplicate) return originalGet(url, config)

  const params = config.params ? JSON.stringify(config.params) : '{}'
  const key = `${url}?${params}`

  // Return existing in-flight request if available
  const inFlight = inFlightGet.get(key)
  if (inFlight) return inFlight

  // Create new request and clean up after completion
  const req = originalGet(url, config).finally(() => inFlightGet.delete(key))
  inFlightGet.set(key, req)
  return req
}) as typeof api.get

// ============================================================================
// Response Interceptor
// ============================================================================

// Handle business logic errors and HTTP errors globally
api.interceptors.response.use(
  (response) => {
    const skipBusiness = response.config.skipBusinessError

    // Unified business response format: { success, message, data }
    if (
      !skipBusiness &&
      response &&
      response.data &&
      typeof response.data.success === 'boolean'
    ) {
      if (!response.data.success) {
        // Show error toast for business failures
        const msg = response.data.message || t('Request failed')
        showServerError(response.data, { fallback: msg })
        markErrorReported(response.data)
      }
    }
    return response
  },
  async (error) => {
    // Audio endpoints request blobs, including JSON error responses.
    if (error?.response?.data instanceof Blob) {
      try {
        error.response.data = JSON.parse(await error.response.data.text())
      } catch {
        // Leave non-JSON transport/provider failures unchanged.
      }
    }
    const skip = error?.config?.skipErrorHandler
    const status = error?.response?.status

    if (status === 401) {
      try {
        useAuthStore.getState().auth.reset()
      } catch {
        /* empty */
      }

      if (!skip) {
        toast.error(t('Session expired!'))
        markErrorReported(error)
      }
    } else if (!skip) {
      showServerError(error)
      markErrorReported(error)
    }
    throw error
  }
)

// ============================================================================
// Common Headers Utility
// ============================================================================

/**
 * Get user ID from localStorage
 */
function getUserId(): string | null {
  try {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('uid')
    }
  } catch {
    /* empty */
  }
  return null
}

/**
 * Get common request headers (for both axios and SSE requests)
 */
export function getCommonHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  const uid = getUserId()
  if (uid) {
    // Transition period: send both BoxAI-User and legacy New-Api-User so
    // local dev proxies targeting un-deployed backends still authenticate.
    headers['BoxAI-User'] = uid
    headers['New-Api-User'] = uid
  }

  return headers
}

// ============================================================================
// Request Interceptor
// ============================================================================

// Attach user ID header for all requests
api.interceptors.request.use((config) => {
  const uid = getUserId()
  if (uid) {
    // Custom header for user identification (keep New-Api-User during transition)
    const headers = config.headers as Record<string, string>
    headers['BoxAI-User'] = uid
    headers['New-Api-User'] = uid
  }
  return config
})

// ============================================================================
// Common API Functions
// ============================================================================

// ----------------------------------------------------------------------------
// User APIs
// ----------------------------------------------------------------------------

// Get current user info
export async function getSelf() {
  const res = await api.get('/api/user/self', {
    // Avoid global 401 toast during guards/preloads
    skipErrorHandler: true,
  })
  return res.data
}

/**
 * Refresh the authenticated user record and propagate updates to every
 * balance/profile surface (sidebar footer, wallet hero, profile tabs).
 */
export async function refreshSelfSession(queryClient?: QueryClient) {
  const res = await getSelf()
  if (res?.success && res.data) {
    useAuthStore.getState().auth.setUser(res.data as AuthUser)
  }
  if (queryClient) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['self-session'] }),
      queryClient.invalidateQueries({ queryKey: ['profile'] }),
      queryClient.invalidateQueries({ queryKey: ['billing', 'wallet'] }),
    ])
  }
  return res
}

// Get user available models
export async function getUserModels(): Promise<{
  success: boolean
  message?: string
  data?: string[]
}> {
  const res = await api.get('/api/user/models')
  return res.data
}

// Get user groups with descriptions and ratios
export async function getUserGroups(): Promise<{
  success: boolean
  message?: string
  data?: Record<string, { desc: string; ratio: number | string }>
}> {
  const res = await api.get('/api/user/self/groups')
  return res.data
}

// ----------------------------------------------------------------------------
// System APIs
// ----------------------------------------------------------------------------

// Get system status
export async function getStatus() {
  const res = await api.get('/api/status')
  return res.data?.data as Record<string, unknown>
}

export interface SystemNotice {
  id: number
  content: string
  created_at: number
}

// Get published system notices, newest first
export async function getNotices(): Promise<{
  success: boolean
  message?: string
  data?: SystemNotice[]
}> {
  const res = await api.get('/api/notices', {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data
}

export interface QuotaForecast {
  quota: number
  spent_24h: number
  spent_7d: number
  daily_spend: number
  /** -1 when there is no recent spend to project from */
  days_left: number
  warning_threshold: number
  low: boolean
}

// Balance runway at the user's recent spending pace
export async function getQuotaForecast(): Promise<QuotaForecast | null> {
  const res = await api.get('/api/user/self/quota-forecast', {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return res.data?.success ? (res.data.data as QuotaForecast) : null
}

// ----------------------------------------------------------------------------
// 2FA Management APIs
// ----------------------------------------------------------------------------

// Get 2FA status
export async function get2FAStatus() {
  const res = await api.get('/api/user/2fa/status')
  return res.data
}

// Setup 2FA
export async function setup2FA() {
  const res = await api.post('/api/user/2fa/setup')
  return res.data
}

// Enable 2FA with verification code
export async function enable2FA(code: string) {
  const res = await api.post('/api/user/2fa/enable', { code })
  return res.data
}

// Disable 2FA with verification code
export async function disable2FA(code: string) {
  const res = await api.post('/api/user/2fa/disable', { code })
  return res.data
}

// Regenerate 2FA backup codes
export async function regenerate2FABackupCodes(code: string) {
  const res = await api.post('/api/user/2fa/backup_codes', { code })
  return res.data
}
