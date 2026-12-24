import { expect } from '@playwright/test';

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
        await newRoom.click();
        await waitForExpeditionScene(page);
        const link = new URL(await page.getByLabel('Room link', { exact: true }).inputValue());
        const roomId = toGroupId(link.href);
        const leave = page.getByRole('button', { name: 'Leave room', exact: true });
        const errors = page.locator('.error-panel');

        const refused = page.waitForResponse((response) =>
            response.request().method() === 'PUT' && response.url().includes(`/groups/${roomId}/members/`)
        );
        await leave.click();
        // The server keeps the membership of a last owner, whose presence has already ended.
        expect((await refused).status()).toBe(403);
        await expect(leave).toHaveCount(0, { timeout: 3_000 });
        await expect(errors).toHaveCount(0);

        // Time enough for a page that would enter the room again, before the reload and after it.
        await page.waitForTimeout(8_000);
        await expect(leave).toHaveCount(0);
        await expect(errors).toHaveCount(0);
        await page.reload();
        await expect(newRoom).toBeEnabled();
        await page.waitForTimeout(5_000);
        await expect(leave).toHaveCount(0);

        await page.evaluate((hash) => void (window.location.hash = hash), link.hash);
        await expect(page.getByText(`Entered ${roomId}.`, { exact: true })).toBeVisible();
        await expect(leave).toBeEnabled();
        await expect(errors).toHaveCount(0);
    }
);
