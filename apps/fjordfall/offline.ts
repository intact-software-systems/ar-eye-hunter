export {};
declare const self: ServiceWorkerGlobalScope;
declare const fjordfallAssets: readonly { readonly path: string; readonly integrity: string; }[];
declare const fjordfallVersion: string;
const prefix = 'fjordfall-shell-';
const version = prefix + fjordfallVersion;
const root = self.registration.scope;
// Static hosts can redirect index.html to the scope. A redirected response cannot serve a navigation.
const files = new Map(fjordfallAssets.map(({ path, integrity }) =>
    [
        path === 'index.html' ? root : new URL(path, root).href,
        integrity
    ] as const
));

self.addEventListener('install', (event) => {
    event.waitUntil(install());
});

async function install() {
    // After an unregister, a worker of this same release can still serve open pages from its cache: keep that one.
    const existed = await caches.has(version);
    try {
        await writeShell();
    }
    catch (error) {
        if (!existed) {
            await caches.delete(version);
        }
        throw error;
    }
}

async function writeShell() {
    const cache = await caches.open(version);
    // Asset names carry a content hash, so an older release's copy is the same file. Only the stable HTML entry needs
    // a fresh build check. Copy only after every download succeeded.
    const entries = await Promise.all([...files].map(async ([url, integrity]) => ({
        url,
        integrity,
        kept: url === root ? undefined : await caches.match(url)
    })));
    await cache.addAll(
        entries.filter(({ kept }) => !kept).map(({ url, integrity }) =>
            new Request(url, { cache: url === root ? 'reload' : 'force-cache', integrity })
        )
    );
    await Promise.all(entries.map(({ url, kept }) => kept && cache.put(url, kept)));
}

self.addEventListener('activate', (event) => {
    event.waitUntil(activate());
});

async function activate() {
    for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== version) {
            await caches.delete(name);
        }
    }
    await self.clients.claim();
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') {
        return;
    }
    const target = new URL(request.url);
    target.hash = '';
    const url = target.href;
    if (files.has(url)) {
        event.respondWith(loadAsset(url, request));
    }
});

async function loadAsset(url: string, request: Request) {
    const cached = await caches.match(url, { cacheName: version });
    if (cached) {
        return cached;
    }
    if (!url.endsWith('.glb')) {
        return fetch(request);
    }
    try {
        return await fetch(request);
    }
    catch {
        // A model may be evicted while offline. Let the scene use its fallback without rejecting respondWith.
        return new Response(null, { status: 503 });
    }
}
