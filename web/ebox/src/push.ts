import { api } from './api'
import type { PushSubscriptionJson } from './api'

/**
 * Web Push for Ebox: the service worker at /ebox/sw.js shows a
 * notification when a task finishes or waits for the user. iOS allows it
 * only in the app added to the Home Screen.
 */

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on'

const SCOPE = '/ebox/'

const standalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  void navigator.serviceWorker.register('/ebox/sw.js', { scope: SCOPE }).catch(() => undefined)
  void retireAgentWorker()
}

/**
 * Ebox was BoxAI Agent at /agent/. That worker keeps its own push
 * subscription, so a browser that kept both would show every notification
 * twice; drop the old one and let the user turn notifications on again here.
 */
async function retireAgentWorker(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration('/agent/').catch(() => undefined)
  if (!registration || !registration.scope.endsWith('/agent/')) return
  const subscription = await registration.pushManager.getSubscription().catch(() => null)
  if (subscription) {
    await api.unsubscribe(subscription.endpoint).catch(() => undefined)
    await subscription.unsubscribe().catch(() => false)
  }
  await registration.unregister().catch(() => false)
}

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}

export async function pushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIOS() && !standalone() ? 'needs-install' : 'unsupported'
  }
  if (Notification.permission === 'denied') return 'denied'
  const registration = await navigator.serviceWorker.getRegistration(SCOPE)
  const subscription = await registration?.pushManager.getSubscription()
  return subscription && Notification.permission === 'granted' ? 'on' : 'off'
}

export async function enablePush(): Promise<PushState> {
  const { publicKey } = await api.pushKey()
  if (!publicKey) throw new Error('notifications are not configured on the server')
  if ((await Notification.requestPermission()) !== 'granted') return 'denied'
  const registration = await navigator.serviceWorker.register('/ebox/sw.js', { scope: SCOPE })
  await navigator.serviceWorker.ready
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  await api.subscribe(subscription.toJSON() as PushSubscriptionJson)
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  const registration = await navigator.serviceWorker.getRegistration(SCOPE)
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) {
    await api.unsubscribe(subscription.endpoint).catch(() => undefined)
    await subscription.unsubscribe()
  }
  return 'off'
}
