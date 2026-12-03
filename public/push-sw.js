// Loaded into the app's service worker (vite.config.ts → workbox.importScripts).
// Shows the reminder sent by the Plant Pal reminder server, and opens the app when tapped.
self.addEventListener('push', (event) => {
  let data = { title: 'Time to water', body: 'Some plants need water today.', count: 0 }
  try { if (event.data) data = { ...data, ...event.data.json() } } catch (_) { /* keep the fallback text */ }
  const scope = self.registration.scope
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: scope + 'icon-192.png',
      badge: scope + 'icon-192.png',
      tag: 'water',
      data: { url: scope },
    }),
    data.count > 0 && self.navigator.setAppBadge ? self.navigator.setAppBadge(data.count).catch(() => {}) : null,
  ]))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) { await w.focus(); return }
    }
    await self.clients.openWindow(url)
  })())
})
