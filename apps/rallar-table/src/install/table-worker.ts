export {};
declare const self: ServiceWorkerGlobalScope;

// Let updates wait for open games to finish before the new worker takes over.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.mode === 'navigate' && request.method === 'GET' && new URL(request.url).pathname === '/') {
        event.respondWith(fetch(request).catch(offlinePage));
    }
});

function offlinePage(): Response {
    return new Response(
        `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rallar Table · Offline</title>
<style>
body { color:#082f21; background:#fcf7ed; margin:15vh auto; width:min(85%,28rem); font:18px/1.5 system-ui }
h1 { font: bold 2.5rem Georgia,serif }
button { padding:.7em 1.4em; font:inherit; color:#fcf7ed; background:#082f21; border:0; border-radius:11px }
</style>
<main>
<p>Rallar Table</p>
<h1>You’re offline</h1>
<p>Reconnect to the network to open your table.</p>
<button onclick="location.reload()">Retry</button>
</main>
</html>`,
        {
            status: 503,
            headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' }
        }
    );
}
