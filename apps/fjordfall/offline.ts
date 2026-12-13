export {};
declare const self: ServiceWorkerGlobalScope;
declare const fjordfallAssets: readonly { readonly path: string; readonly integrity: string; }[];
declare const fjordfallVersion: string;
const prefix = 'fjordfall-shell-';
const version = prefix + fjordfallVersion;
const root = self.registration.scope;
const files = new Map(fjordfallAssets.map(({ path, integrity }) => [new URL(path, root).href, integrity]));

self.addEventListener('install', (event) => {
    event.waitUntil(install());
});

async function install() {
    const cache = await caches.open(version);
    await cache.addAll([...files].map(([url, integrity]) => new Request(url, { cache: 'reload', integrity })));
}

self.addEventListener('activate', (event) => {
    event.waitUntil(removeOldBuilds());
});

async function removeOldBuilds() {
    for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== version) {
            await caches.delete(name);
        }
    }
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') {
        return;
    }
    const target = new URL(request.url);
    target.hash = '';
    const url = target.href === root ? new URL('index.html', root).href : target.href;
    if (files.has(url)) {
        event.respondWith(loadAsset(url, request));
    }
});

async function loadAsset(url: string, request: Request) {
    const cached = await caches.match(url, { cacheName: version });
    return cached ?? fetch(request);
}
