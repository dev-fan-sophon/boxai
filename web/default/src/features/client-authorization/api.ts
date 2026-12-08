import { api } from '@/lib/api'

export type AuthorizationRequest = {
  id: string
  client_id: string
  client_name: string
  redirect_uri: string
  status: string
  expires_at: number
}

export type AuthorizationProduct = 'connect' | 'connector' | 'mcp' | 'admin-mcp'

/** MCP clients authorize through the OAuth endpoints under /api/mcp/oauth. */
function requestsPath(product: AuthorizationProduct) {
  if (product === 'mcp') return '/api/mcp/oauth/authorization-requests'
  if (product === 'admin-mcp') {
    return '/api/admin-mcp/oauth/authorization-requests'
  }
  // Earlier Connect releases sign in through the legacy /api/v1/connector flow.
  if (product === 'connector') {
    return '/api/v1/connector/authorization-requests'
  }
  return `/api/${product}/authorization-requests`
}

type ApiEnvelope<T> = { success?: boolean; message?: string; data?: T }

export async function getAuthorizationRequest(
  requestId: string,
  product: AuthorizationProduct
): Promise<AuthorizationRequest> {
  const response = await api.get<
    AuthorizationRequest | ApiEnvelope<AuthorizationRequest>
  >(`${requestsPath(product)}/${encodeURIComponent(requestId)}`, {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  const body = response.data
  if ('data' in body && body.data) return body.data
  return body as AuthorizationRequest
}

export async function decideAuthorization(
  requestId: string,
  approve: boolean,
  product: AuthorizationProduct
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
