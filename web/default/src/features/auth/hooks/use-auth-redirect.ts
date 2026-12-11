import { useNavigate } from '@tanstack/react-router'
import i18n from 'i18next'

import type { User } from '@/features/users/types'
import { getSelf } from '@/lib/api'
import { normalizeReturnTarget } from '@/lib/normalize-return-target'
import { useAuthStore } from '@/stores/auth-store'

function getSavedLanguage(user: User): string | undefined {
  const userData = user as Record<string, unknown>
  if (typeof userData.language === 'string') {
    return userData.language
  }

  if (typeof userData.setting !== 'string') {
    return undefined
  }

  try {
    const setting = JSON.parse(userData.setting) as { language?: unknown }
    return typeof setting.language === 'string' ? setting.language : undefined
  } catch {
    return undefined
  }
}

/**
 * Hook for handling authentication redirects and user data management
 */
export function useAuthRedirect() {
  const navigate = useNavigate()
  const { auth } = useAuthStore()

  /**
   * Handle successful login
   * @param userData - Optional user data from login response
   * @param redirectTo - Redirect path after login
   */
  const handleLoginSuccess = async (
    userData?: { id?: number } | null,
    redirectTo?: string
  ) => {
    // The login payload is the user; storing it lets the profile request send
    // the New-Api-User header before the full profile replaces it.
    if (userData?.id) {
      auth.setUser(userData as User)
    }

    // Fetch and set user data
    try {
      const self = await getSelf()
      if (self?.success && self.data) {
        const user = self.data as User
        auth.setUser(user)

        // Restore saved language preference
        const savedLang = getSavedLanguage(user)
        if (savedLang && savedLang !== i18n.language) {
          i18n.changeLanguage(savedLang)
        }
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to fetch user data:', error)
    }

    // Navigate to target page
    const targetPath = normalizeReturnTarget(redirectTo)
    // BoxAI Agent is a separate app under /agent/, outside this router.
    if (targetPath === '/agent' || targetPath.startsWith('/agent/')) {
      window.location.replace(targetPath)
      return
    }
    navigate({ to: targetPath, replace: true })
  }

  /**
   * Redirect to 2FA page
   */
  const redirectTo2FA = () => {
    navigate({ to: '/otp', replace: true })
  }

  /**
   * Redirect to login page
   */
  const redirectToLogin = (redirectTo?: string) => {
    navigate({
      to: '/sign-in',
      search: redirectTo ? { redirect: redirectTo } : undefined,
      replace: true,
    })
  }

  /**
   * Redirect to register page
   */
  const redirectToRegister = () => {
    navigate({ to: '/sign-up', replace: true })
  }

  return {
    handleLoginSuccess,
    redirectTo2FA,
    redirectToLogin,
    redirectToRegister,
  }
}
