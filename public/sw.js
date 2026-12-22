/* Emanet service worker: shows alerts that arrive as push notifications. No caching: every screen is live data. */

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** Lets an open window refresh its screen straight away. */
function tellWindows(message) {
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((windows) => windows.forEach((client) => client.postMessage(message)));
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  // Every push must show a notification: browsers revoke silent ones.
  const show = self.registration.showNotification(data.title || "Emanet Backup", {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: data.tag || undefined,
    // "Back online" replaces "offline", and should still be noticed.
    renotify: Boolean(data.tag),
    lang: data.lang || "",
    dir: data.dir || "auto",
    timestamp: Date.now(),
    data: { url: data.url || "/" },
  });

  event.waitUntil(Promise.all([show, tellWindows({ type: "emanet:notification" })]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (!open) {
        await self.clients.openWindow(url);
        return;
      }
      await open.focus();
      try {
        // Only works for pages this worker controls.
        await open.navigate(url);
      } catch {
        open.postMessage({ type: "emanet:open", url });
      }
    })(),
  );
});
