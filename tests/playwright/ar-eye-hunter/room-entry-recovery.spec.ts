import { expect, type Page } from '@playwright/test';

import { observeBrowserWebGlContexts } from '../../../packages/shared-test/observe-browser-web-gl-contexts.ts';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { roomEntryRecoveryJourney } from '../room-entry-recovery-journey.ts';
import { openArenaOperations, signInRoomPlayer, toGroupId } from '../room-player-journey.ts';
import { RoomSocketInterruption } from '../room-socket-interruption.ts';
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
        const arenaId = await createArena(page);
        const activeRow = page.locator('.room-row.active');
        const leave = page.getByRole('button', { name: 'Leave arena', exact: true });
        const errors = page.locator('.error-panel');
        const link = new URL(await page.getByLabel('Room link', { exact: true }).inputValue());
        await leaveAsLastOwner(page, arenaId);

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

roomBrowserTest(
    'the creator who left their arena enters another without leaving it again, and comes back as its owner',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => void pageErrors.push(error.message));
        await Promise.all([signInRoomPlayer(guest, 'bob', 'arena'), signInRoomPlayer(page, 'alice', 'arena')]);
        const [otherId, arenaId] = await Promise.all([createArena(guest), createArena(page)]);
        const activeRow = page.locator('.room-row.active');

        for (const entry of ['row', 'Quick Join'] as const) {
            await roomBrowserTest.step(`enters another by ${entry}`, async () => {
                await leaveAsLastOwner(page, arenaId);
                const leavesAgain = recordLeaveRequests(page, arenaId);
                if (entry === 'row') {
                    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
                    await page.locator(`button[data-room-id="${otherId}"]`).click();
                }
                else {
                    await page.getByRole('button', { name: 'Quick Join', exact: true }).click();
                }
                await expect(activeRow).toHaveAttribute('data-room-id', otherId);
                // Time enough for a second leave of the first arena to be sent, refused and shown.
                await page.waitForTimeout(4_000);
                expect(leavesAgain).toEqual([]);
                await expect(page.getByText(/leaving .* failed|API (PUT|POST)/)).toHaveCount(0);
                await expect(page.locator('.error-panel')).toHaveCount(0);
                expect(pageErrors).toEqual([]);

                await page.locator(`button[data-room-id="${arenaId}"]`).click();
                await expect(activeRow).toHaveAttribute('data-room-id', arenaId);
                // The server lets only an owner or an admin change the listing, and this arena has no admin.
                await page.getByRole('button', { name: 'Unlist room', exact: true }).click();
                // Listed again, the arena is what it was at the start for the next way in.
                await page.getByRole('button', { name: 'List room', exact: true }).click();
                await expect(page.getByRole('button', { name: 'Unlist room', exact: true })).toBeEnabled();
                await expect(page.getByText('Could not change room listing', { exact: false })).toHaveCount(0);
                expect(pageErrors).toEqual([]);
            });
        }
    }
);

roomBrowserTest(
    'a new connection does not bring the creator back into the arena they left',
    async ({ page }) => {
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        const socket = await RoomSocketInterruption.install(page);
        await signInRoomPlayer(page, 'alice', 'arena');
        const arenaId = await createArena(page);
        await leaveAsLastOwner(page, arenaId);
        const presenceWrites: string[] = [];
        page.on('request', (request) => {
            if (request.method() === 'PUT' && request.url().includes(`/groups/${arenaId}/sessions/`)) {
                presenceWrites.push(request.url());
            }
        });

        await socket.disconnect();
        await page.waitForTimeout(3_000);
        await socket.reconnect();

        // A page that returns to its arena does so within 2 s of its new connection.
        await page.waitForTimeout(8_000);
        expect(presenceWrites).toEqual([]);
        await expect(page.locator('.room-row.active')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Leave arena', exact: true })).toHaveCount(0);
    }
);

async function createArena(page: Page): Promise<string> {
    await page.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(page.locator('.room-row.active')).toHaveCount(1);
    return toGroupId(await page.getByLabel('Room link', { exact: true }).inputValue());
}

/** The server keeps the membership of a last owner, whose presence has already ended. */
async function leaveAsLastOwner(page: Page, arenaId: string): Promise<void> {
    const refused = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().includes(`/groups/${arenaId}/members/alice/`)
    );
    const leave = page.getByRole('button', { name: 'Leave arena', exact: true });
    await leave.click();
    expect((await refused).status()).toBe(403);
    await expect(page.locator('.room-row.active')).toHaveCount(0, { timeout: 3_000 });
    await expect(leave).toHaveCount(0);
    await expect(page.locator('.error-panel')).toHaveCount(0);
}

/** The requests that end the page's presence or its membership in the arena from now on. */
function recordLeaveRequests(page: Page, arenaId: string): readonly string[] {
    const requests: string[] = [];
    page.on('request', (request) => {
        const url = request.url();
        if (url.includes(`/groups/${arenaId}/`) && (url.includes('/disconnect/') || url.includes('/members/'))) {
            requests.push(url);
        }
    });
    return requests;
}

/** Timed in the page, whose slow frames would delay a step of the test; the address holds no link before, so it changes. */
async function leaveAndOpenLink(leaveArena: HTMLElement | SVGElement, hash: string): Promise<void> {
    leaveArena.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Shorter than a leave: its two requests alone took 0.4 s on a local server.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const heard = new Promise((resolve) => window.addEventListener('hashchange', resolve, { once: true }));
    window.location.hash = hash;
    await heard;
}
