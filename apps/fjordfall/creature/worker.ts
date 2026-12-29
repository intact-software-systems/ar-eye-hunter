export {};
declare const self: ServiceWorkerGlobalScope;
declare const studioFiles: readonly [string, string][];
declare const studioVersion: string;

const prefix = 'creature-studio-';
const cacheName = prefix + studioVersion;
const scope = self.registration.scope;
const assets = new Map(studioFiles.map(([name, integrity]) => [
    name === 'index.html' ? scope : new URL(name, scope).href,
    integrity
]));

self.addEventListener('install', (event) => {
    event.waitUntil(installStudio());
});

async function installStudio() {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets].map(([url, integrity]) => new Request(url, { integrity, cache: 'reload' })));
}

self.addEventListener('activate', (event) => event.waitUntil(activateStudio()));
async function activateStudio() {
    for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== cacheName) {
            await caches.delete(key);
        }
    }
    await self.clients.claim();
}

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') {
        return;
    }
    const url = new URL(event.request.url);
    if (
        event.request.mode === 'navigate' && url.origin === self.location.origin &&
        (url.pathname === new URL(scope).pathname || url.pathname === new URL('index.html', scope).pathname)
    ) {
        url.pathname = new URL(scope).pathname;
        url.search = '';
    }
    if (assets.has(url.href)) {
        event.respondWith(caches.match(url.href, { cacheName }).then((response) => response ?? fetch(event.request)));
    }
});

self.addEventListener('message', (event) => {
    if (event.data === 'check-installation') {
        event.waitUntil(checkInstallation(event.ports[0]));
    }
});
async function checkInstallation(port: MessagePort) {
    const cache = await caches.open(cacheName);
    const installed = new Set((await cache.keys()).map((request) => request.url));
    port.postMessage([...assets.keys()].every((url) => installed.has(url)));
}
