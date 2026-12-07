import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'

import { isPlaygroundImageModel } from '@/features/playground/lib/studio/image-request-schema'
import { useAuthStore } from '@/stores/auth-store'

import { CreateWorkspaceContext } from '../context/workspace-context'
import {
  getImageCapabilities,
  imageCapabilitiesQueryKey,
} from '../lib/image-capabilities-api'

/**
 * Per-model image contract for the selected group. Guests skip the request:
 * the endpoint needs a session and must not trip the global 401 handler.
 */
export function useImageCapabilities(
  group: string,
  model: string,
  enabled = true
) {
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const workspace = useContext(CreateWorkspaceContext)
  const catalogModel = workspace?.findCatalogModel(model)
  return useQuery({
    queryKey: imageCapabilitiesQueryKey(group, model),
    queryFn: () => getImageCapabilities(group, model),
    enabled:
      enabled &&
      signedIn &&
      Boolean(group && model) &&
      isPlaygroundImageModel(model, catalogModel),
    staleTime: 5 * 60_000,
  })
}
