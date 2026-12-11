/**
 * Configuration comes from the environment; in production the systemd unit
 * loads /opt/boxai/agent.env. Required values are read lazily so tests can
 * import modules without a full environment.
 */

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`${name} is required`)
  }
  return value
}

function port(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${name} must be a valid port`)
  }
  return value
}

export const config = {
  get port() {
    return port('AGENT_PORT', 3200)
  },
  get host() {
    return process.env.AGENT_HOST?.trim() || '127.0.0.1'
  },
  get dataDir() {
    return process.env.AGENT_DATA_DIR?.trim() || './data'
  },
  get gatewayBaseUrl() {
    return (
      process.env.GATEWAY_BASE_URL?.trim().replace(/\/+$/, '') ||
      'http://127.0.0.1:3000'
    )
  },
  get internalSecret() {
    return required('INTERNAL_SERVICE_SECRET')
  },
  get tavilyApiKey() {
    return required('TAVILY_API_KEY')
  },
  /**
   * Local development only: act as this user without a session and bill
   * model calls to AGENT_DEV_API_KEY through the public /v1 API, because the
   * internal secret only exists on the production host.
   */
  get devUserId() {
    const raw = process.env.AGENT_DEV_USER_ID?.trim()
    return raw ? Number(raw) : 0
  },
  get vapidPublicKey() {
    return process.env.AGENT_VAPID_PUBLIC_KEY?.trim() || ''
  },
  get vapidPrivateKey() {
    return process.env.AGENT_VAPID_PRIVATE_KEY?.trim() || ''
  },
  get devApiKey() {
    return process.env.AGENT_DEV_API_KEY?.trim() || ''
  },
}

export function assertConfig(): void {
  if (config.devUserId) {
    if (!config.devApiKey) throw new Error('AGENT_DEV_API_KEY is required')
    return
  }
  void config.internalSecret
  void config.tavilyApiKey
}
