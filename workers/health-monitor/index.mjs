function timingSafeEqual(a, b) {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i]
  return diff === 0
}

export function healthErrors(heartbeat, now) {
  if (!heartbeat || !Number.isFinite(heartbeat.timestamp) || Math.abs(now - heartbeat.timestamp) > 300) {
    return ['Host heartbeat missing or older than five minutes']
  }
  return Array.isArray(heartbeat.errors) ? heartbeat.errors : ['Invalid host heartbeat']
}

async function readR2Json(object) {
  if (!object) return null
  try {
    return await object.json()
  } catch {
    return null
  }
}

export async function check(env) {
  const now = Math.floor(Date.now() / 1000)
  const errors = []
  for (const [path, key, expected] of [['/api/status', 'success', true], ['/chat-api/readyz', 'status', 'ok']]) {
    try {
      const response = await fetch('https://you-box.com' + path, { signal: AbortSignal.timeout(15000), cache: 'no-store' })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        errors.push(path + ' unhealthy')
        continue
      }
      const data = await response.json()
      if (!data || data[key] !== expected) errors.push(path + ' unhealthy')
    } catch {
      errors.push(path + ' unreachable')
    }
  }
  const heartbeat = await env.BACKUPS.get('ovh/monitor/heartbeat.json')
  errors.push(...healthErrors(await readR2Json(heartbeat), now))
  const previous = await env.BACKUPS.get('ovh/monitor/state.json')
  const parsedState = await readR2Json(previous)
  const state =
    parsedState && typeof parsedState === 'object'
      ? {
          failures: Number.isInteger(parsedState.failures) && parsedState.failures >= 0 ? parsedState.failures : 0,
          alerted: Boolean(parsedState.alerted),
          notified: Number.isFinite(parsedState.notified) ? parsedState.notified : 0,
        }
      : { failures: 0, alerted: false, notified: 0 }
  state.failures = errors.length ? state.failures + 1 : 0
  await env.BACKUPS.put('ovh/monitor/state.json', JSON.stringify(state))
  const alert = state.failures >= 2 && (!state.alerted || now - state.notified >= 3600)
  const recovery = !errors.length && state.alerted
  if (alert || recovery) {
    await env.EMAIL.send({
      from: env.ALERT_FROM,
      to: env.ALERT_TO,
      subject: alert ? '[BoxAI] Production health alert' : '[BoxAI] Production recovered',
      text: alert ? errors.join('\n') : 'Public API, Chat, host heartbeat and backup checks are healthy.',
    })
    state.alerted = alert
    state.notified = now
    await env.BACKUPS.put('ovh/monitor/state.json', JSON.stringify(state))
  }
  return { healthy: errors.length === 0, errors, notified: alert || recovery }
}

export default {
  async scheduled(_event, env) {
    console.log(JSON.stringify(await check(env)))
  },
  async fetch(request, env) {
    const token = typeof env.CHECK_TOKEN === 'string' ? env.CHECK_TOKEN.trim() : ''
    const auth = request.headers.get('Authorization') ?? ''
    if (request.method !== 'POST' || !token || !timingSafeEqual(auth, `Bearer ${token}`)) {
      return new Response('Not found', { status: 404 })
    }
    try {
      return Response.json(await check(env))
    } catch (error) {
      return Response.json({ error: error.message }, { status: 500 })
    }
  },
}
