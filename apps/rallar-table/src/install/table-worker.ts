import { openCourtAlertClick } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { courtReadyNotification } from '@shared-web/browser/rooms/events/court-alert-notification.ts';

import { scope } from '../table-participants.ts';

declare const self: ServiceWorkerGlobalScope;

// Let updates wait for open games to finish before the new worker takes over.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
    if (event.data === 'table:match-calls' && event.source && 'id' in event.source) {
        event.ports[0]?.postMessage(event.source.id);
    }
    if (event.data === 'table:check-alert-support') {
        event.ports[0]?.postMessage('table:can-open-alert');
    }
});

self.addEventListener('push', (event) => {
    const notification = courtReadyNotification(event.data?.json());
    const { lobby } = notification.options.data;
    if (lobby.applicationId === scope.applicationId && lobby.workspaceId === scope.workspaceId) {
        event.waitUntil(self.registration.showNotification('Your table is ready', {
            ...notification.options,
            body: 'Open Game Night to check your seat.'
        }));
    }
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const call = event.notification.data;
    if (call?.kind === 'table:match-call') {
        event.waitUntil(openMatchCall(call.clientId, call.tag));
        return;
    }
    event.waitUntil(openCourtAlertClick({
        scope: self.registration.scope,
        // The browser may deny access on property read. Keep that read inside the SDK storage boundary.
        get storage() {
            return self.caches;
        },
        message: event.notification.data,
        windows: () => self.clients.matchAll({ type: 'window', includeUncontrolled: true }),
        openWindow: (url) => self.clients.openWindow(url)
    }));
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.mode === 'navigate' && request.method === 'GET' && new URL(request.url).pathname === '/') {
        event.respondWith(fetch(request).catch(offlinePage));
    }
});

async function openMatchCall(clientId: string, tag: string) {
    const tab = await self.clients.get(clientId);
    if (tab && 'focus' in tab && typeof tab.focus === 'function') {
        tab.postMessage({ kind: 'table:match-call', tag });
        // A background tab can still receive the call when browser policy denies focus.
        await tab.focus().catch(() => undefined);
    }
}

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
