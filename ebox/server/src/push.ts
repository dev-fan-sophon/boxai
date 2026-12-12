import webpush from 'web-push'

import { config } from './config.ts'
import { inQuietHours, prefsOf } from './prefs.ts'
import type { PushKind } from './prefs.ts'
import { deletePushSubscription, pushSubscriptions } from './store.ts'

/**
 * Web Push to the user's installed browsers and PWAs. It tells them a task
 * finished or needs an answer while they are not looking at it. Without VAPID
 * keys configured it does nothing.
 */

let configured = false
function ready(): boolean {
  if (configured) return true
  const { vapidPublicKey, vapidPrivateKey } = config
  if (!vapidPublicKey || !vapidPrivateKey) return false
  webpush.setVapidDetails('mailto:support@you-box.com', vapidPublicKey, vapidPrivateKey)
  configured = true
  return true
}

export type PushMessage = { title: string; body: string; url: string; tag: string }

/**
 * Sends to every device the user subscribed; returns how many took it. With
 * a `kind`, the user's switch for that kind and their quiet hours decide
 * whether it goes at all; without one (a test) it always goes.
 */
export async function notifyUser(userId: number, message: PushMessage, kind?: PushKind): Promise<number> {
  if (!ready()) return 0
  if (kind) {
    const prefs = prefsOf(userId)
    if (!prefs.notify[kind] || inQuietHours(prefs, Date.now())) return 0
  }
  const payload = JSON.stringify(message)
  const results = await Promise.all(
    pushSubscriptions(userId).map(async (subscription) => {
      try {
        await webpush.sendNotification(subscription, payload, { TTL: 24 * 60 * 60, urgency: 'high' })
        return true
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        // The browser dropped the subscription: forget it.
        if (status === 404 || status === 410) deletePushSubscription(subscription.endpoint)
        else console.error('agent push failed:', status ?? error)
        return false
      }
    })
  )
  return results.filter(Boolean).length
}
