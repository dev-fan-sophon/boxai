import { askComputer, deviceById } from '../devices.ts'
import type { ComputerResult } from '../devices.ts'
import { checkHost } from '../mailbox.ts'
import { ConnectProblem } from './connectors.ts'
import type { Fetch, Settings } from './connectors.ts'

/**
 * Reaches a system either from Ebox's own server, or, for one that only
 * answers inside the company's network, through a computer there that runs
 * BoxAI Connect. The person at that computer allows the address once, and it
 * passes on requests to that address only. Nothing of a request is recorded:
 * it may hold a password or a session.
 */

function problem(result: ComputerResult): ConnectProblem {
  if (result.denied) return new ConnectProblem('permission', 'the address was not allowed on the computer')
  if (/^unknown action/.test(result.error ?? '')) return new ConnectProblem('update', 'update BoxAI Connect on that computer first')
  switch (result.code) {
    case 'unsent':
      return new ConnectProblem('computer', 'the computer that reaches this system is offline')
    case 'not_allowed':
      return new ConnectProblem('permission', 'the address was not allowed on the computer')
    case 'certificate':
      return new ConnectProblem('certificate', 'the system shows another certificate than before')
    default:
      return new ConnectProblem('connect', 'the system could not be reached')
  }
}

function through(deviceId: string): Fetch {
  return async (url, init) => {
    const device = deviceById(deviceId)
    if (!device) throw new ConnectProblem('computer', 'the computer that reaches this system is no longer paired')
    const result = await askComputer(
      device,
      'system_request',
      { url, method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers)), body: typeof init?.body === 'string' ? init.body : '' },
      { signal: init?.signal ?? undefined }
    )
    if (!result.ok || !result.status) throw problem(result)
    const headers = new Headers()
    for (const cookie of result.cookies ?? []) headers.append('set-cookie', cookie)
    return new Response(result.status === 204 || result.status === 304 ? null : Buffer.from(result.body_base64 ?? '', 'base64'), { status: result.status, headers })
  }
}

/** The way to a system. The address is checked again on every read: a name can come to point elsewhere. */
export async function wayTo(settings: Pick<Settings, 'url' | 'via'>): Promise<Fetch> {
  if (settings.via) return through(settings.via)
  if (settings.url) {
    await checkHost(new URL(settings.url).hostname).catch(() => {
      throw new ConnectProblem('address', 'the system’s address could not be reached from the internet')
    })
  }
  return fetch
}

/** Asks at the computer whether Ebox may read this address there. Answered at once when it was allowed before. */
export async function askToAllow(deviceId: string, url: string, name: string): Promise<void> {
  const device = deviceById(deviceId)
  if (!device) throw new ConnectProblem('computer', 'the computer that reaches this system is no longer paired')
  const result = await askComputer(device, 'system_allow', { url, name }, { confirm: true })
  if (!result.ok) throw problem(result)
}
