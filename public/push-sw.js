/* Aura Push — service worker.
 *
 * Deux façons de l'utiliser :
 *   1. workbox.importScripts: ["push-sw.js"] (vite-plugin-pwa, generateSW) ;
 *   2. copier ce fichier comme service worker principal et y ajouter ton cache.
 *
 * Payload attendu :
 *   { title, body, url, tag, icon, badge, actions: [{ action, title }] }
 */

const DEFAULT_TITLE = "Aura";
const DEFAULT_BODY = "Nouvelle notification";
const DEFAULT_URL = "/";

function parsePayload(event) {
  const fallback = { title: DEFAULT_TITLE, body: DEFAULT_BODY, url: DEFAULT_URL };
  if (!event.data) return fallback;

  try {
    return { ...fallback, ...JSON.parse(event.data.text()) };
  } catch {
    return { ...fallback, body: event.data.text() || fallback.body };
  }
}

function scopeOrigin() {
  return new URL(self.registration.scope).origin;
}

/** N'ouvre que des URL du périmètre de l'app (pas de javascript:, data:, externe). */
function safeUrl(value) {
  try {
    const url = new URL(String(value || DEFAULT_URL), self.registration.scope);
    return url.origin === scopeOrigin() ? url.href : DEFAULT_URL;
  } catch {
    return DEFAULT_URL;
  }
}

function safeAsset(value) {
  if (!value) return undefined;
  try {
    const url = new URL(String(value), self.registration.scope);
    if (url.origin === scopeOrigin()) return url.href;
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    return undefined;
  } catch {
    return undefined;
  }
}

function sameAppClient(client) {
  try {
    return new URL(client.url).origin === scopeOrigin();
  } catch {
    return false;
  }
}

async function notifyClients(payload) {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  for (const client of clients) {
    if (sameAppClient(client)) {
      client.postMessage({ type: "AURA_PUSH", payload });
    }
  }
}

async function showNotification(data) {
  const options = {
    body: data.body,
    tag: data.tag ?? `aura-${Date.now()}`,
    data: {
      url: safeUrl(data.url),
      ...(data.data ?? {}),
    },
  };

  const icon = safeAsset(data.icon);
  const badge = safeAsset(data.badge);
  if (icon) options.icon = icon;
  if (badge) options.badge = badge;
  if (Array.isArray(data.actions) && data.actions.length > 0) {
    options.actions = data.actions.slice(0, 2);
  }
  if (data.silent) options.silent = true;

  await self.registration.showNotification(data.title || DEFAULT_TITLE, options);
}

self.addEventListener("push", (event) => {
  const data = parsePayload(event);

  event.waitUntil(
    (async () => {
      try {
        await showNotification(data);
      } catch {
        await self.registration.showNotification(data.title || DEFAULT_TITLE, {
          body: data.body,
          data: { url: safeUrl(data.url) },
        });
      }
      await notifyClients(data);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (sameAppClient(client)) {
            client.postMessage({ type: "AURA_PUSH_RESUBSCRIBE" });
          }
        }
      }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data ?? {};
  const url = safeUrl(data.url);
  const payload = { ...data, url };

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clients) => {
        const appClients = clients.filter(sameAppClient);
        if (appClients.length > 0) {
          const client = appClients[0];
          await client.focus();
          client.postMessage({ type: "AURA_NAV", payload });
          return;
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(url);
        }
      }),
  );
});
