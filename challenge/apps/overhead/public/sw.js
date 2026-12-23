// Overhead's service worker. Three jobs:
//
//   1. show an alert when a push arrives (lib/push.js sends them);
//   2. when an alert is tapped, bring the app forward on the right tab, or
//      open it there;
//   3. keep a copy of the app's own files, so it opens with no signal and
//      shows the last sky the phone saw.
//
// It lives at <mount>/sw.js, so its scope is this app alone - never the lab
// or a sibling app. Every address below is relative to that.

const VERSION = 'v1';
const SHELL = `overhead-shell-${VERSION}`;
const FILES = ['./', 'app.css', 'app.js', 'overhead-core.js', 'land.js', 'stars.js', 'cities.js', 'verify-banner.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest'];
const TABS = ['tonight', 'sky', 'passes', 'launches'];

self.addEventListener('install', (e) => {
  // A file that will not download must not stop the worker installing:
  // alerts matter more than the offline copy.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('overhead-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first, so a fix is live the moment it ships; the copy is only for
// when there is no network. The sky itself (api/...) is never answered from
// a copy here: the page keeps its own last answer and says how old it is.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel.startsWith('api/')) return;
  const key = rel === '' || req.mode === 'navigate' ? './' : rel;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && FILES.includes(key) && !url.search) {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put(key, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await (await caches.open(SHELL)).match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  // The only thing taken from the message about where to go is WHICH of the
  // app's own tabs - never an address.
  const m = /^\.\/#([a-z]+)$/.exec(text(d.url, 40));
  const tab = m && TABS.includes(m[1]) ? m[1] : '';
  e.waitUntil(self.registration.showNotification(text(d.title, 120) || 'Overhead', {
    body: text(d.body, 400),
    tag: text(d.tag, 64) || 'overhead',
    icon: 'icon-192.png',
    badge: 'badge-96.png',
    data: { tab },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const tab = e.notification.data && TABS.includes(e.notification.data.tab) ? e.notification.data.tab : '';
  const scope = self.registration.scope;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = open.find((c) => c.url.startsWith(scope));
    if (mine) {
      await mine.focus().catch(() => {});
      mine.postMessage({ type: 'overhead-open', tab: tab || 'tonight' });
      return;
    }
    await self.clients.openWindow(new URL(tab ? `./#${tab}` : './', scope).href);
  })());
});

function keyBytes(b64url) {
  const s = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// A browser may replace a phone's subscription on its own. The page leaves
// what the server needs (the rounded place, the time zone, the choices) in
// a cache of its own, so alerts carry on without the app being opened.
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    try {
      const hit = await (await caches.open('overhead-config')).match('config');
      if (!hit) return;
      const cfg = await hit.json();
      const { key } = await (await fetch('api/push/key')).json();
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await fetch('api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), lat: cfg.lat, lon: cfg.lon, tz: cfg.tz, prefs: cfg.prefs }),
      });
    } catch (err) { /* the page checks again the next time it is opened */ }
  })());
});
