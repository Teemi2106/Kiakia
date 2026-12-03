// public/sw.js
//
// Limited-purpose service worker. It only caches immutable, same-origin
// Next static assets. HTML, RSC payloads, API requests, user data, and
// transactional responses always go to the network. The same worker also
// handles Web Push subscriptions.

const STATIC_CACHE = "kiakia-static-v1";
const STATIC_CACHE_PREFIX = "kiakia-static-";
const MAX_CACHED_STATIC_ASSETS = 160;

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(STATIC_CACHE_PREFIX) && name !== STATIC_CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.cache === "reload" || request.cache === "no-store") return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    !url.pathname.startsWith("/_next/static/") ||
    !/\.(?:m?js|css|woff2?|ttf|otf)$/i.test(url.pathname)
  ) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
      if (
        response.ok &&
        response.type === "basic" &&
        cacheControl.includes("immutable") &&
        !response.headers.has("set-cookie") &&
        !/cookie/i.test(response.headers.get("vary") ?? "")
      ) {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHED_STATIC_ASSETS)).map((key) => cache.delete(key)));
      }
      return response;
    })(),
  );
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }

  const { title, body, orderId, audience } = payload;
  if (!title) return;

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body ?? "",
      icon: "/assets/logo-mark.png",
      badge: "/assets/logo-mark.png",
      // Collapses a burst of updates on the same order into one visible
      // notification instead of stacking a new one per status change —
      // renotify still alerts the user, it just replaces the prior one
      // rather than piling up alongside it.
      tag: orderId ? `order-${orderId}` : undefined,
      renotify: Boolean(orderId),
      data: { orderId: orderId ?? null, audience: audience ?? "customer" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const orderId = event.notification.data?.orderId;
  const audience = event.notification.data?.audience ?? "customer";
  // The web app's two route groups keep separate order-detail paths for
  // the same order id — /orders/[id] (customer) vs /dashboard/orders/[id]
  // (vendor staff). The push payload's own `audience` (set by the web-push
  // Edge Function from which side of notifications a row belonged to) is
  // what a service worker can't otherwise infer.
  const ordersBasePath = audience === "vendor" ? "/dashboard/orders" : "/orders";
  const targetPath = orderId
    ? audience === "vendor"
      ? `${ordersBasePath}/${orderId}`
      : `${ordersBasePath}/${orderId}/tracking`
    : ordersBasePath;

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });

      // Reuse an already-open KiaKia tab rather than opening a new one, same
      // instinct as the rider app's own notification-tap handler
      // (subscribeToOfferNotificationTaps).
      for (const client of clientsList) {
        if (client.url.includes(self.location.origin) && "focus" in client) {
          await client.focus();
          if ("navigate" in client) await client.navigate(targetPath);
          return;
        }
      }

      await self.clients.openWindow(targetPath);
    })(),
  );
});
