import { useQuery } from '@tanstack/react-query'

import {
  getAudioCapabilities,
  inferFallbackAudioCapabilities,
  type AudioModelCapabilities,
} from '@/features/playground/lib/studio/audio-capabilities'
import { useAuthStore } from '@/stores/auth-store'

export function audioCapabilitiesQueryKey(group: string, model: string) {
  return ['playground', 'audio-capabilities', group, model] as const
}

/**
 * Queries server audio capabilities when authenticated and falls back to
 * client model inference so Studio renders immediately without flicker.
 */
export function useAudioCapabilities(
  group: string,
  model: string,
  enabled = true
) {
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const fallback = model ? inferFallbackAudioCapabilities(model) : null
  const query = useQuery<AudioModelCapabilities | null>({
    queryKey: audioCapabilitiesQueryKey(group, model),
    queryFn: () => getAudioCapabilities(group, model),
    enabled: signedIn && enabled && Boolean(model),
    staleTime: 5 * 60_000,
    placeholderData: fallback,
  })
  return {
    ...query,
    data: query.data ?? fallback,
  }
}
