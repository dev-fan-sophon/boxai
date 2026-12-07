/**
 * All configuration comes from the environment; in production the systemd
 * unit loads /opt/boxai/chat.env. Required values are read lazily so test
 * files can import modules without a full environment; assertConfig() runs
 * at service startup and refuses to boot without the internal secret,
 * because every capability (billing, session resolution, sandbox builds)
 * flows through the gateway with it.
 */

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`${name} is required`)
  }
  return value
}

export const config = {
  get port() {
    const raw = process.env.CHAT_SERVICE_PORT?.trim()
    if (!raw) return 3100
    if (!/^\d+$/.test(raw)) {
      throw new Error('CHAT_SERVICE_PORT must be a valid port')
    }
    const port = Number(raw)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('CHAT_SERVICE_PORT must be a valid port')
    }
    return port
  },
  get host() {
    return process.env.CHAT_SERVICE_HOST?.trim() || '127.0.0.1'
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
  get databaseUrl() {
    return required('DATABASE_URL')
  },
  get tavilyApiKey() {
    return required('TAVILY_API_KEY')
  },
}

export function assertConfig(): void {
  void config.internalSecret
  void config.databaseUrl
  void config.tavilyApiKey
}
