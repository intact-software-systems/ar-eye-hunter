import { expect } from '@playwright/test';

import { observeBrowserWebGlContexts } from '../../../packages/shared-test/observe-browser-web-gl-contexts.ts';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { roomEntryRecoveryJourney } from '../room-entry-recovery-journey.ts';
import { openArenaOperations, signInRoomPlayer } from '../room-player-journey.ts';
import { scheduleThroughControls } from '../scheduled-session-journey.ts';

roomBrowserTest(
    'recovers committed room entry after a lost response and plays together after reload',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await roomEntryRecoveryJourney(page, guest, 'arena');
    }
);

roomBrowserTest(
    'a guest reserves before loading the solo arena and keeps the preview on reopening Ops',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await signInRoomPlayer(page, 'alice', 'arena');
        const session = await scheduleThroughControls(page, 300_000, { guestBooking: true });
        await guest.addInitScript(observeBrowserWebGlContexts);
        await guest.goto(session.link);
        await openArenaOperations(guest);
        const booking = guest.getByRole('region', { name: 'Guest reservation' });
        await booking.getByRole('button', { name: 'Reserve as a guest' }).click();
        await expect(booking).toContainText('Your lobby seat is reserved.');
        const documentRoot = guest.locator('html');
        expect(await documentRoot.getAttribute('data-test-webgl-contexts')).toBeNull();

        await guest.getByRole('button', { name: 'Close Ops', exact: true }).click();
        const canvas = guest.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await openArenaOperations(guest);
        await expect(booking).toContainText('Your lobby seat is reserved.');
        await expect(canvas).toBeVisible();
        await expect(documentRoot).toHaveAttribute('data-test-webgl-contexts', '1');
    }
);
