import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { expect } from '@playwright/test';
import { openArenaOperations, signInRoomPlayer } from '../room-player-journey.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { guestSessionBookingJourney, scheduleThroughControls, scheduledSessionPlayJourney, scheduledSessionRecoveryJourney } from '../scheduled-session-journey.ts';

roomBrowserTest(
    'schedules, reserves, reloads, reconfirms and cancels an arena session through visible controls',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        roomBrowserTest.setTimeout(240_000);
        await scheduledSessionRecoveryJourney(page, guest, 'arena');
    }
);

roomBrowserTest(
    'claims scheduled seats and plays together after the host explicitly starts',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        roomBrowserTest.setTimeout(240_000);
        await scheduledSessionPlayJourney(page, guest, 'arena');
    }
);

roomBrowserTest('a guest recovers a booking after a lost response and enters while a forwarded link starts a separate visit',
    async ({ page, guest, browser }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        roomBrowserTest.setTimeout(180_000);
        await guestSessionBookingJourney({ page, guest, browser, game: 'arena' });
    });

roomBrowserTest('moves the only guest reservation while the original browser stays open', async ({ page, guest, browser }) => {
    roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
    await signInRoomPlayer(page, 'alice', 'arena');
    const session = await scheduleThroughControls(page, 300_000, true);
    let handshakeAttempts = 0;
    let recoveredWatchReady = false;
    await guest.routeWebSocket('**/session/guest/watch', socket => {
        if (++handshakeAttempts === 1) {
            socket.onMessage(() => socket.close({ code: 1013, reason: 'Booking watch timed out' }));
            return;
        }
        socket.connectToServer().onMessage(frame => {
            if (frame === 'ready') recoveredWatchReady = true;
            socket.send(frame);
        });
    });
    await guest.goto(session.link);
    await openArenaOperations(guest);
    const source = guest.getByRole('region', { name: 'Guest reservation' });
    await source.getByRole('button', { name: 'Reserve as a guest' }).click();
    await expect(source).toContainText('Your lobby seat is reserved.');

    await expect.poll(() => recoveredWatchReady).toBe(true);
    const receivingPage = await browser.newPage();
    try {
        await receivingPage.goto(session.link);
        await openArenaOperations(receivingPage);
        const destination = receivingPage.getByRole('region', { name: 'Guest reservation' });
        await expect(destination.getByRole('button', { name: 'Reserve as a guest' })).toBeDisabled();
        await expect(source.getByRole('button', { name: 'Get transfer code' })).toBeVisible();
        await source.getByRole('button', { name: 'Get transfer code' }).click();
        const code = await source.getByLabel('Your transfer code', { exact: true }).innerText();
        await destination.getByLabel('Enter transfer code', { exact: true }).fill(code);
        await destination.getByRole('button', { name: 'Transfer my place' }).click();

        await expect(destination).toContainText('Your lobby seat is reserved.');
        await expect(source).toContainText('Your place moved to another browser.');
        await expect(source.getByRole('button', { name: 'Claim my lobby seat' })).toHaveCount(0);
        // A fresh owner may offer the same seat back. Go away before redemption so the returning view must recover it.
        await destination.getByRole('button', { name: 'Get transfer code' }).click();
        const returnCode = await destination.getByLabel('Your transfer code', { exact: true }).innerText();
        await receivingPage.goto('about:blank');
        await source.getByLabel('Enter transfer code', { exact: true }).fill(returnCode);
        await source.getByRole('button', { name: 'Transfer my place' }).click();
        await expect(source).toContainText('Your lobby seat is reserved.');
        // Force the mount preview to render before the returning observer's subscription is acknowledged.
        const allowReady = Promise.withResolvers<void>();
        let readyDelivered = false;
        await receivingPage.routeWebSocket('**/session/guest/watch', socket => {
            socket.connectToServer().onMessage(async frame => {
                if (frame === 'ready') {
                    await allowReady.promise;
                    readyDelivered = true;
                }
                socket.send(frame);
            });
        });
        await receivingPage.goto(session.link);
        await openArenaOperations(receivingPage);
        await expect(destination).toContainText('Your place moved to another browser.');
        await expect(destination.getByRole('button', { name: 'Claim my lobby seat' })).toHaveCount(0);
        const previewAfterSubscription = receivingPage.waitForRequest(request =>
            readyDelivered && request.method() === 'POST' &&
            new URL(request.url()).pathname.endsWith('/groups/' + session.groupId + '/session/guest/preview'));
        allowReady.resolve();
        const preview = await (await previewAfterSubscription).response();
        expect(preview?.ok()).toBe(true);
        expect(await preview?.json()).toMatchObject({ participation: 'transferred' });
        await assertIdleViewReads(receivingPage, 'guest-booking');
        await source.getByRole('button', { name: 'Claim my lobby seat' }).click();
        await expect(guest.getByText(`Entered ${session.groupId}.`, { exact: true })).toBeVisible();
    } finally {
        await receivingPage.close();
    }
});
