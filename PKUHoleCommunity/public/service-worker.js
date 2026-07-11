import { registerRoute } from 'workbox-routing';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { setCacheNameDetails, clientsClaim } from 'workbox-core';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

setCacheNameDetails({ prefix: 'PKUHoleCE' });

// A deployment must replace the cached application shell immediately. Without
// this, the new worker waits until every old tab is closed and can keep serving
// a frontend built with an obsolete API address.
self.skipWaiting();

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

clientsClaim();
cleanupOutdatedCaches();

// A newly activated worker also refreshes tabs still running an older bundle.
// This is essential for the classic UI, whose previous bundle may stay open
// for days without another full navigation.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((clients) =>
      Promise.all(clients.map((client) => client.navigate(client.url))),
    ),
  );
});

precacheAndRoute(self.__WB_MANIFEST, {});

registerRoute(
  /(manifest.webmanifest|static\/(fonts_7|bg)\/.*)$/,
  new CacheFirst({
    cacheName: 'PKUHoleCE',
    plugins: [
      new ExpirationPlugin({
        maxAgeSeconds: 1296000,
        purgeOnQuotaError: false,
      }),
    ],
  }),
  'GET',
);
