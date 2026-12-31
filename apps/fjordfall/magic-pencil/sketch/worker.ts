import '../../creature/worker.ts';

declare const self: ServiceWorkerGlobalScope;

// Existing tabs keep their in-memory work. New navigations get the latest installed sketchbook.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
