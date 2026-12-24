import { expect } from '@playwright/test';

import { observeBrowserWebGlContexts } from '../../../packages/shared-test/observe-browser-web-gl-contexts.ts';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { roomEntryRecoveryJourney } from '../room-entry-recovery-journey.ts';
import { openArenaOperations, signInRoomPlayer, toGroupId } from '../room-player-journey.ts';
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

roomBrowserTest(
    'a room link opened while its player is leaving that arena brings them back in',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await signInRoomPlayer(page, 'alice', 'arena');
        await page.getByRole('button', { name: 'New Arena', exact: true }).click();
        const link = new URL(await page.getByLabel('Room link', { exact: true }).inputValue());
        const arenaId = new URLSearchParams(link.hash.split('?')[1]).get('groupId');
        await signInRoomPlayer(guest, 'bob', 'arena');
        await guest.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(guest.getByText(`Entered ${arenaId}.`)).toBeVisible();

        const left = guest.waitForResponse((response) =>
            response.request().method() === 'PUT' && response.url().includes(`/groups/${arenaId}/members/bob/`)
        );
        await guest.getByRole('button', { name: 'Leave arena', exact: true }).evaluate(leaveAndOpenLink, link.hash);
        // Until the server has answered the leave, the page can still show the arena it is leaving.
        await left;

        await expect(guest.getByText(`Entered ${arenaId}.`)).toBeVisible();
        await expect(guest.locator('.room-row.active')).toHaveAttribute('data-room-id', arenaId!);
    }
);

roomBrowserTest(
    'the creator of an arena who leaves it is out at once, also after a reload, and can come back',
    async ({ page }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await signInRoomPlayer(page, 'alice', 'arena');
        await page.getByRole('button', { name: 'New Arena', exact: true }).click();
        const activeRow = page.locator('.room-row.active');
        const leave = page.getByRole('button', { name: 'Leave arena', exact: true });
        const errors = page.locator('.error-panel');
        await expect(activeRow).toHaveCount(1);
        const link = new URL(await page.getByLabel('Room link', { exact: true }).inputValue());
        const arenaId = toGroupId(link.href);

        const refused = page.waitForResponse((response) =>
            response.request().method() === 'PUT' && response.url().includes(`/groups/${arenaId}/members/alice/`)
        );
        await leave.click();
        // The server keeps the membership of a last owner, whose presence has already ended.
        expect((await refused).status()).toBe(403);
        await expect(activeRow).toHaveCount(0, { timeout: 3_000 });
        await expect(leave).toHaveCount(0);
        await expect(errors).toHaveCount(0);

        // Time enough for a page that would enter the arena again, before the reload and after it.
        await page.waitForTimeout(8_000);
        await expect(activeRow).toHaveCount(0);
        await expect(errors).toHaveCount(0);
        await page.reload();
        await openArenaOperations(page);
        await expect(page.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
        await page.waitForTimeout(5_000);
        await expect(activeRow).toHaveCount(0);
        await expect(leave).toHaveCount(0);

        await page.evaluate((hash) => void (window.location.hash = hash), link.hash);
        await expect(page.getByText(`Entered ${arenaId}.`)).toBeVisible();
        await expect(activeRow).toHaveAttribute('data-room-id', arenaId);
        await expect(errors).toHaveCount(0);
    }
);

/** Timed in the page, whose slow frames would delay a step of the test; the address holds no link before, so it changes. */
async function leaveAndOpenLink(leaveArena: HTMLElement | SVGElement, hash: string): Promise<void> {
    leaveArena.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Shorter than a leave: its two requests alone took 0.4 s on a local server.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const heard = new Promise((resolve) => window.addEventListener('hashchange', resolve, { once: true }));
    window.location.hash = hash;
    await heard;
}
