// BoxAI Agent service worker: shows Web Push notifications (a task finished
// or needs an answer) and opens the task when one is tapped.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = { title: 'BoxAI Agent', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'BoxAI Agent', {
      body: message.body || '',
      tag: message.tag,
      renotify: Boolean(message.tag),
      icon: '/agent/logo.png',
      badge: '/agent/apple-touch-icon.png',
      data: { url: message.url || '/agent/' },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/agent/', self.location.origin).href
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if (!client.url.startsWith(`${self.location.origin}/agent`)) continue
        await client.focus()
        if (client.url !== url) client.postMessage({ type: 'open', url })
        return
      }
      await self.clients.openWindow(url)
    })()
  )
})
