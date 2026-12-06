import { expect, type Browser } from '@playwright/test';
import { openArenaOperations } from './room-player-journey.ts';

declare const self: EventTarget & { readonly registration: ServiceWorkerRegistration; readonly clients: { openWindow(url: string): Promise<object | null> } };
declare class PushEvent extends Event {
    constructor(type: 'push', init: { readonly data: string });
}
declare class NotificationEvent extends Event {
    constructor(type: 'notificationclick', init: { readonly notification: Notification });
}

export async function scheduledSeatWorkerJourney(browser: Browser): Promise<void> {
    const context = await browser.browserType().launchPersistentContext('', { channel: 'chromium', permissions: ['notifications'] });
    try {
        const guest = await context.newPage();
        const origin = 'http://127.0.0.1:5186';
        const room = { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'worker-notice' };
        const offer = { type: 'rallar-seat-ready', room, offerRevision: 5, tag: 'd'.repeat(32) };
        const opening = { type: 'rallar-standby-open', room, tag: 'e'.repeat(32) };
        const cases = [
            { participation: 'offered', standby: false, message: offer, button: 'Accept seat offer' },
            { participation: 'offer-expired', standby: false, message: offer, status: 'Your earlier seat offer expired.' },
            { participation: 'waiting', standby: true, message: opening, button: 'Confirm standby' },
            { participation: 'none', standby: false, message: opening, status: 'Standby is closed.' },
            { participation: 'standby-offered', standby: true, message: offer, button: 'Accept seat' },
            { participation: 'offer-expired', standby: true, message: offer, button: 'Rejoin standby' }
        ];
        let current = cases[0]!;
        let previews = 0;
        let mutations = 0;
        await context.route('**/session/guest/preview', route => {
            previews++;
            const now = Date.now();
            const live = current.message.type === 'rallar-standby-open' || current.standby;
            const startsAtEpochMs = live ? now - 2_000 : now + 3_600_000;
            const schedule = { startsAtEpochMs, revision: 1, cancelledAtEpochMs: null, guestBooking: true,
                ...(live && { liveStandby: true }), ...(live && !current.standby && { startedAtEpochMs: now - 1_000 }) };
            return route.fulfill({ json: {
                roomRef: room, displayName: 'Worker offer', schedule, serverNowEpochMs: now, maxPlayers: 2, availableSeats: 0,
                timing: { phase: live ? 'start-ready' : 'upcoming', lobbyOpensAtEpochMs: schedule.startsAtEpochMs - 600_000, startsAtEpochMs: schedule.startsAtEpochMs,
                    reservationsExpireAtEpochMs: schedule.startsAtEpochMs + 600_000 }, isOrganizer: false, canReserve: false, canEnter: false,
                admissionDenial: 'group-full', participation: current.participation,
                ...(live && { standbyOpen: current.standby }),
                ...((current.participation === 'offered' || current.participation === 'standby-offered') &&
                    { offer: { revision: 5, expiresAtEpochMs: now + 60_000 } })
            } });
        });
        context.on('request', request => { if (request.url().includes('/session/guest/requests/')) mutations++; });
        await context.grantPermissions(['notifications'], { origin });
        await guest.goto(origin);
        await guest.evaluate(async () => {
            await navigator.serviceWorker.register('./seat-alert-worker.js', { type: 'module', scope: './' });
            await navigator.serviceWorker.ready;
        });
        const worker = context.serviceWorkers().find(candidate => candidate.url().endsWith('/seat-alert-worker.js'));
        expect(worker).toBeDefined();
        await guest.close();
        for (const scenario of cases) {
            current = scenario;
            const message = current.message;
            const before = previews;
            await worker!.evaluate(async payload => {
                const registration = self.registration;
                const push = new PushEvent('push', { data: JSON.stringify(payload) });
                let completion: Promise<void> | undefined;
                Object.defineProperty(push, 'waitUntil', { value: (task: Promise<void>) => { completion = task; } });
                self.dispatchEvent(push);
                await completion;
                const [notification] = await registration.getNotifications({ tag: payload.tag });
                const title = payload.type === 'rallar-standby-open' ? 'Standby is open' : 'Your seat offer is ready';
                if (notification?.title !== title) throw new Error('The service worker did not display the expected notification.');
            }, message);
            // Chromium grants clients.openWindow activation only for a trusted OS click. Capture that call and
            // perform the requested navigation in a new browser window after dispatching its synthetic counterpart.
            const launch = await worker!.evaluate(async tag => {
                const [notification] = await self.registration.getNotifications({ tag });
                const target = Promise.withResolvers<string>();
                const clients = self.clients;
                const original = Object.getOwnPropertyDescriptor(clients, 'openWindow');
                Object.defineProperty(clients, 'openWindow', { configurable: true, value: async (url: string) => { target.resolve(url); return null; } });
                try {
                    const click = new NotificationEvent('notificationclick', { notification });
                    let completion: Promise<void> | undefined;
                    Object.defineProperty(click, 'waitUntil', { value: (task: Promise<void>) => { completion = task; } });
                    self.dispatchEvent(click);
                    await completion;
                    return await target.promise;
                } finally {
                    if (original) Object.defineProperty(clients, 'openWindow', original);
                    else Reflect.deleteProperty(clients, 'openWindow');
                }
            }, message.tag);
            const url = new URL(launch);
            expect(url.origin).toBe(origin);
            expect(new URLSearchParams(url.hash.split('?')[1]).get('groupId')).toBe(room.groupId);
            const page = await context.newPage();
            await page.goto(launch);
            await openArenaOperations(page);
            const panel = page.getByRole('region', { name: 'Guest reservation' });
            if (current.button) await expect(panel.getByRole('button', { name: current.button, exact: true })).toBeEnabled();
            if (current.status) await expect(panel).toContainText(current.status);
            if (current.participation === 'offer-expired' || current.participation === 'none') {
                await expect(panel.getByRole('button', { name: /^Accept seat/ })).toHaveCount(0);
                await expect(panel.getByRole('button', { name: 'Confirm standby' })).toHaveCount(0);
            }
            expect(previews).toBeGreaterThan(before);
            expect(mutations).toBe(0);
            await page.close();
        }
    } finally { await context.close(); }
}
