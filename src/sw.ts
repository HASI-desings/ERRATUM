/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { putShared } from './app/lib/idb';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Android share target: the shared PDF is stored on the device and the app picks it up.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const files = form.getAll('file').filter((f): f is File => f instanceof File);
        const file = files.find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) ?? files[0];
        if (file) await putShared({ id: crypto.randomUUID(), name: file.name || 'shared.pdf', blob: file, at: Date.now() });
      } catch {
        // The app reports a missing shared file to the user.
      }
      return Response.redirect('/?shared=1', 303);
    })(),
  );
});

// Single-page app: every navigation is served the cached shell.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/vendor\//, /^\/share-target/] }));

// Fonts, OCR data and pdf.js resources are fetched once, then served from the device.
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith('/vendor/'),
  new CacheFirst({ cacheName: 'erratum-vendor', plugins: [new ExpirationPlugin({ maxEntries: 600, purgeOnQuotaError: true })] }),
);
