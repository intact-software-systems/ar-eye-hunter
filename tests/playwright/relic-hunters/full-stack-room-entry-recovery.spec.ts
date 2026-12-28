import { expect, type Page } from '@playwright/test';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { roomEntryRecoveryJourney } from '../room-entry-recovery-journey.ts';
import { toGroupId } from '../room-player-journey.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

roomBrowserTest(
    'recovers committed room entry after a lost response and plays together after reload',
    async ({ page, guest }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await roomEntryRecoveryJourney(page, guest, 'relic');
    }
);

roomBrowserTest(
    'the creator of a room who leaves it is out at once, also after a reload, and can come back',
    async ({ page }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        await registerRelicHunter(page, 'creator');
        const newRoom = page.getByRole('button', { name: 'New Room', exact: true });
        const { roomId, hash } = await createRoom(page);
        const leave = page.getByRole('button', { name: 'Leave room', exact: true });
        const errors = page.locator('.error-panel');
        await leaveAsLastOwner(page, roomId);

        // Time enough for a page that would enter the room again, before the reload and after it.
        await page.waitForTimeout(8_000);
        await expect(leave).toHaveCount(0);
        await expect(errors).toHaveCount(0);
        await page.reload();
        await expect(newRoom).toBeEnabled();
        await page.waitForTimeout(5_000);
        await expect(leave).toHaveCount(0);

        await page.evaluate((link) => void (window.location.hash = link), hash);
        await expect(page.getByText(`Entered ${roomId}.`, { exact: true })).toBeVisible();
        await expect(leave).toBeEnabled();
        await expect(errors).toHaveCount(0);
    }
);

roomBrowserTest(
    'the creator who left their room starts another without leaving it again, and comes back by its link as its owner',
    async ({ page }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the local server and built SPA.');
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => void pageErrors.push(error.message));
        await registerRelicHunter(page, 'creator');
        const first = await createRoom(page);
        await leaveAsLastOwner(page, first.roomId);
        const leavesAgain: string[] = [];
        page.on('request', (request) => {
            if (new RegExp(`/groups/${first.roomId}/(members/|sessions/[^/]+/disconnect/)`).test(request.url())) {
                leavesAgain.push(request.url());
            }
        });

        const second = await createRoom(page);
        expect(second.roomId).not.toBe(first.roomId);
        // Time enough for a second leave of the first room to be sent, refused and shown.
        await page.waitForTimeout(4_000);
        expect(leavesAgain).toEqual([]);
        await expect(page.getByText(/leaving .* failed|API (PUT|POST)/)).toHaveCount(0);

        await leaveAsLastOwner(page, second.roomId);
        await page.evaluate((link) => void (window.location.hash = link), first.hash);
        await expect(page.getByText(`Entered ${first.roomId}.`, { exact: true })).toBeVisible();
        // The server lets only an owner or an admin change the listing, and this room has no admin.
        await page.getByRole('button', { name: 'Unlist room', exact: true }).click();
        await expect(page.getByRole('button', { name: 'List room', exact: true })).toBeEnabled();
        await expect(page.getByText('Could not change room listing', { exact: false })).toHaveCount(0);
        await expect(page.locator('.error-panel')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    }
);

async function createRoom(page: Page): Promise<Readonly<{ roomId: string; hash: string; }>> {
    await page.getByRole('button', { name: 'New Room', exact: true }).click();
    await waitForExpeditionScene(page);
    const link = await page.getByLabel('Room link', { exact: true }).inputValue();
    return { roomId: toGroupId(link), hash: new URL(link).hash };
}

/** The server keeps the membership of a last owner, whose presence has already ended. */
async function leaveAsLastOwner(page: Page, roomId: string): Promise<void> {
    const refused = page.waitForResponse((response) =>
        response.request().method() === 'PUT' && response.url().includes(`/groups/${roomId}/members/`)
    );
    const leave = page.getByRole('button', { name: 'Leave room', exact: true });
    await leave.click();
    expect((await refused).status()).toBe(403);
    await expect(leave).toHaveCount(0, { timeout: 3_000 });
    await expect(page.locator('.error-panel')).toHaveCount(0);
}
