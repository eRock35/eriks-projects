// Eyeball's service worker. Three jobs:
//
//   1. show the notification when a push arrives (lib/push.js sends them);
//   2. when it is tapped, bring the app forward on Today, or open it there;
//   3. keep a copy of the app's own files, so the game opens with no signal
//      (every chart is made on the phone; only alerts and crews need a network).
//
// It lives at <mount>/sw.js, so its scope is this app alone - never the lab
// or a sibling app. Every address below is relative to that.

const VERSION = 'v1';
const SHELL = `eyeball-shell-${VERSION}`;
const FILES = ['./', 'app.css', 'app.js', 'eyeball-core.js', 'verify-banner.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  // A file that will not download must not stop the worker installing:
  // the notification matters more than the offline copy.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('eyeball-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first, so a fix is live the moment it ships; the copy is only for
// when there is no network. Nothing under api/ is ever answered from a copy.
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
  // Nothing in the message says where to go: a tap always opens this app.
  e.waitUntil(self.registration.showNotification(text(d.title, 120) || 'Eyeball', {
    body: text(d.body, 300),
    tag: text(d.tag, 64) || 'eyeball',
    icon: 'icon-192.png',
    badge: 'badge-96.png',
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const scope = self.registration.scope;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = open.find((c) => c.url.startsWith(scope));
    if (mine) {
      await mine.focus().catch(() => {});
      mine.postMessage({ type: 'eyeball-open' });
      return;
    }
    await self.clients.openWindow(new URL('./', scope).href);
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
// what the server needs (the time zone, the hour, the last day played) in a
// cache of its own, so the daily notification carries on without the app
// being opened.
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    try {
      const hit = await (await caches.open('eyeball-config')).match('config');
      if (!hit) return;
      const cfg = await hit.json();
      const { key } = await (await fetch('api/push/key')).json();
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await fetch('api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), tz: cfg.tz, prefs: cfg.prefs, lastDay: cfg.lastDay, streak: cfg.streak }),
      });
    } catch (err) { /* the page checks again the next time it is opened */ }
  })());
});
