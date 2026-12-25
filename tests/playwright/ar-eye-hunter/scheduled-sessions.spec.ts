import { expect, type Page } from '@playwright/test';
import { assertIdleViewReads } from '../assert-idle-view-reads.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { openArenaOperations, signInRoomPlayer } from '../room-player-journey.ts';
import { scheduledSeatWorkerJourney } from '../scheduled-seat-worker-journey.ts';
import {
    guestSessionBookingJourney,
    scheduledSessionPlayJourney,
    scheduledSessionRecoveryJourney,
    scheduleThroughControls
} from '../scheduled-session-journey.ts';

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

roomBrowserTest(
    'a guest recovers a booking after a lost response and enters while a forwarded link starts a separate visit, until told that the seat has ended',
    async ({ page, guest, browser }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        roomBrowserTest.setTimeout(180_000);
        await guestSessionBookingJourney({ page, guest, browser, game: 'arena' });
    }
);

roomBrowserTest(
    'moves the only guest reservation while the original browser stays open',
    async ({ page, guest, browser }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        await signInRoomPlayer(page, 'alice', 'arena');
        const session = await scheduleThroughControls(page, 300_000, { guestBooking: true });
        let handshakeAttempts = 0;
        let recoveredWatchReady = false;
        await guest.routeWebSocket('**/session/guest/watch', (socket) => {
            if (++handshakeAttempts === 1) {
                socket.onMessage(() => socket.close({ code: 1013, reason: 'Booking watch timed out' }));
                return;
            }
            socket.connectToServer().onMessage((frame) => {
                if (frame === 'ready') {
                    recoveredWatchReady = true;
                }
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
            await receivingPage.routeWebSocket('**/session/guest/watch', (socket) => {
                socket.connectToServer().onMessage(async (frame) => {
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
            const previewAfterSubscription = receivingPage.waitForRequest((request) =>
                readyDelivered && request.method() === 'POST' &&
                new URL(request.url()).pathname.endsWith('/groups/' + session.groupId + '/session/guest/preview')
            );
            allowReady.resolve();
            const preview = await (await previewAfterSubscription).response();
            expect(preview?.ok()).toBe(true);
            expect(await preview?.json()).toMatchObject({ participation: 'transferred' });
            await assertIdleViewReads(receivingPage, 'guest-booking');
            await source.getByRole('button', { name: 'Claim my lobby seat' }).click();
            await expect(guest.getByText(`Entered ${session.groupId}.`, { exact: true })).toBeVisible();
            // A guest who leaves is signed out without being told that the seat has ended.
            await guest.getByRole('button', { name: 'Leave arena', exact: true }).click();
            await expect(guest.getByLabel('Username', { exact: true })).toBeVisible({ timeout: 30_000 });
            await expect(guest.getByRole('alertdialog')).toHaveCount(0);
        }
        finally {
            await receivingPage.close();
        }
    }
);

function dateAfter(days: number) {
    return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function publishThreeDates(page: Page) {
    await signInRoomPlayer(page, 'alice', 'arena');
    await openArenaOperations(page);
    await page.getByRole('button', { name: 'Host a weekly series' }).click();
    const publish = page.getByRole('form', { name: 'Publish weekly series' });
    await publish.getByLabel('Allow live standby for dates in this series').check();
    await publish.getByLabel('Series title').fill('Saturday pickup');
    await publish.getByLabel('First date').fill(dateAfter(8));
    await publish.getByLabel('End date').fill(dateAfter(23));
    await publish.getByLabel('Weekly local time').fill('18:00');
    await publish.getByLabel('Time zone').fill('UTC');
    await publish.getByRole('button', { name: 'Publish weekly series' }).click();
    const season = page.getByRole('region', { name: 'Weekly series', exact: true });
    await expect(season.getByRole('link', { name: 'Book this date' })).toHaveCount(3);
    return season;
}

roomBrowserTest(
    'reschedules one occurrence without changing the other dates or entering a season end',
    async ({ page }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        const season = await publishThreeDates(page);
        const options = season.getByLabel('Manage date').locator('option');
        const previous = await options.allTextContents();
        await season.getByLabel('Manage date').selectOption('2');
        await expect(season.getByLabel('End date')).toHaveCount(0);
        await season.getByLabel('Apply to').selectOption('future');
        await expect(season.getByLabel('End date')).toHaveValue(dateAfter(23));
        await season.getByLabel('Apply to').selectOption('date');
        await season.getByLabel('Date', { exact: true }).fill(dateAfter(16));
        await season.getByLabel('Local time', { exact: true }).fill('23:30');
        await season.getByLabel('Time zone').fill('America/Puerto_Rico');
        await season.getByRole('button', { name: 'Preview changes' }).click();
        await expect(season.getByText(/reschedule · 0 bookings/)).toBeVisible();
        await season.getByRole('button', { name: 'Confirm changes' }).click();
        await expect(options).toHaveText([previous[0]!, dateAfter(16), previous[2]!]);
        await expect(season.getByLabel('Manage date')).toHaveValue('2');
        await expect(season.getByLabel('Date', { exact: true })).toHaveValue(dateAfter(17));
        await expect(season.getByLabel('Local time', { exact: true })).toHaveValue('03:30');
        await expect(season.getByRole('button', { name: 'Confirm changes' })).toHaveCount(0);
    }
);

roomBrowserTest(
    'publishes a weekly series, books an individual date and previews its cancellation',
    async ({ page, guest, browser }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
        roomBrowserTest.setTimeout(120_000);
        const season = await publishThreeDates(page);
        const invitation = await season.getByLabel('Series invitation').inputValue();

        await guest.goto(invitation);
        await openArenaOperations(guest);
        const publicSeason = guest.getByRole('region', { name: 'Weekly series', exact: true });
        await expect(publicSeason).toContainText('Live standby is available when the lobby opens.');
        const dates = publicSeason.getByRole('link', { name: 'Book this date' });
        await dates.nth(1).click();
        await openArenaOperations(guest);
        const booking = guest.getByRole('region', { name: 'Guest reservation' });
        await expect(booking).toContainText('Live standby is available when the lobby opens.');
        await booking.getByRole('button', { name: 'Reserve as a guest' }).click();
        await expect(booking).toContainText('Your lobby seat is reserved.');
        await season.getByLabel('Manage date').selectOption('2');
        await season.getByRole('combobox', { name: 'Date change', exact: true }).selectOption('cancel');
        await season.getByRole('button', { name: 'Preview changes' }).click();
        await expect(season.getByText(/cancel · [1-9]\d* bookings/)).toBeVisible();
        await expect(booking).toContainText('Your lobby seat is reserved.');
        const otherPlayer = await browser.newPage();
        try {
            await otherPlayer.goto(invitation);
            await openArenaOperations(otherPlayer);
            await otherPlayer.getByRole('link', { name: 'Book this date' }).first().click();
            await openArenaOperations(otherPlayer);
            const unrelatedBooking = otherPlayer.getByRole('region', { name: 'Guest reservation' });
            const reread = page.waitForResponse((response) =>
                response.url().endsWith('/dates/2/host') && response.ok()
            );
            await unrelatedBooking.getByRole('button', { name: 'Reserve as a guest' }).click();
            await expect(unrelatedBooking).toContainText('Your lobby seat is reserved.');
            await reread;
        }
        finally {
            await otherPlayer.close();
        }
        await season.getByRole('button', { name: 'Confirm changes' }).click({ timeout: 4_000 });
        await expect(booking).toContainText('The organizer cancelled this session.');
        await expect(season.getByRole('link', { name: 'Book this date' })).toHaveCount(2);
    }
);

roomBrowserTest(
    'opens a closed scheduled seat notification in its worker and rechecks a current or expired offer',
    async ({ browser }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the built Arena service worker.');
        roomBrowserTest.setTimeout(120_000);
        await scheduledSeatWorkerJourney(browser);
    }
);

roomBrowserTest('starting gameplay closes live standby on the host action', async ({ page, guest }) => {
    roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
    roomBrowserTest.setTimeout(180_000);
    await scheduledSessionPlayJourney(page, guest, 'arena', { liveStandby: true });
});

roomBrowserTest('starts the match when the host\'s session calls take longer than 5 s', async ({ page, guest }) => {
    roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the actual API and built SPA.');
    roomBrowserTest.setTimeout(180_000);
    await scheduledSessionPlayJourney(page, guest, 'arena', { liveStandby: true, sessionCallDelayMs: 3_000 });
});
