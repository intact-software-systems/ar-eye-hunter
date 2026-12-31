import '../../creature/worker.ts';

declare const self: ServiceWorkerGlobalScope;

// Existing tabs keep their in-memory work. New navigations get the latest installed sketchbook.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));

// Sites may shorten the .html address. Versioned links also need the same page when offline.
self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.mode !== 'navigate' || request.method !== 'GET') {
        return;
    }
    const url = new URL(request.url);
    const page = new URL('sketchbook.html', self.registration.scope);
    if (url.origin !== page.origin || url.href === page.href || !/^\/sketchbook(?:\.html)?\/?$/.test(url.pathname)) {
        return;
    }
    event.respondWith(caches.match(page.href).then((response) => response ?? fetch(request)));
});
