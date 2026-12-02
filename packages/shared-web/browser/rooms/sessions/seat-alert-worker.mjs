import { seatAlertNotification } from './seat-alert-notification.ts';

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
    const notice = seatAlertNotification(self.registration.scope, event.data?.json());
    event.waitUntil(self.registration.showNotification(notice.title, notice.options));
});
self.addEventListener('notificationclick', event => {
    const notice = seatAlertNotification(self.registration.scope, event.notification.data);
    event.notification.close();
    event.waitUntil(self.clients.openWindow(notice.url));
});
