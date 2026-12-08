import { api } from '@/lib/api'

export type DesktopAuthorizationRequest = {
  id: string
  client_id: string
  client_name: string
  redirect_uri: string
  status: string
  expires_at: number
}

export type AuthorizationProduct = 'desktop' | 'connect' | 'mcp' | 'admin-mcp'

/** MCP clients authorize through the OAuth endpoints under /api/mcp/oauth. */
function requestsPath(product: AuthorizationProduct) {
  if (product === 'mcp') return '/api/mcp/oauth/authorization-requests'
  if (product === 'admin-mcp') {
    return '/api/admin-mcp/oauth/authorization-requests'
  }
  return `/api/${product}/authorization-requests`
}

type ApiEnvelope<T> = { success?: boolean; message?: string; data?: T }

export async function getDesktopAuthorizationRequest(
  requestId: string,
  product: AuthorizationProduct = 'desktop'
): Promise<DesktopAuthorizationRequest> {
  const response = await api.get<
    DesktopAuthorizationRequest | ApiEnvelope<DesktopAuthorizationRequest>
  >(`${requestsPath(product)}/${encodeURIComponent(requestId)}`, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  const body = response.data
  if ('data' in body && body.data) return body.data
  return body as DesktopAuthorizationRequest
}

export async function decideDesktopAuthorization(
  requestId: string,
  approve: boolean,
  product: AuthorizationProduct = 'desktop'
): Promise<{ status: string; redirect_uri: string }> {
  const response = await api.post<
    | { status: string; redirect_uri: string }
    | ApiEnvelope<{ status: string; redirect_uri: string }>
  >(
    `${requestsPath(product)}/${encodeURIComponent(requestId)}/decision`,
    { approve },
    { skipBusinessError: true, skipErrorHandler: true }
  )
  const body = response.data
  if ('data' in body && body.data) return body.data
  return body as { status: string; redirect_uri: string }
}
