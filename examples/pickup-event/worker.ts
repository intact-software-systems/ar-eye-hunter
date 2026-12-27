import { openCourtAlertClick } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { courtReadyNotification } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

declare const self: ServiceWorkerGlobalScope;
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
    if (event.data === 'pickup:check-alert-support') {
        event.ports[0]?.postMessage('pickup:can-open-alert');
    }
});
self.addEventListener('push', (event) => {
    const notice = courtReadyNotification(event.data?.json());
    event.waitUntil(self.registration.showNotification(notice.title, notice.options));
});
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const message: CourtAlertMessage = event.notification.data;
    event.waitUntil(openCourtAlertClick({
        scope: self.registration.scope,
        get storage() {
            return self.caches;
        },
        message,
        async windows() {
            const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
            // A pickup tab can only refresh its own lobby. An unqualified URL may be the creation form.
            return clients.filter((client) => new URL(client.url).searchParams.get('event') === message.lobby.groupId);
        },
        openWindow: (url) => self.clients.openWindow(url)
    }));
});
