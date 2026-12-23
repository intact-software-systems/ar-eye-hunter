import { expect, type Page } from '@playwright/test';
import { roomBrowserTest, setDeviceClockAhead } from '../room-browser-fixture.ts';
import { joinRelicHuntersWithKeeper } from '../room-player-journey.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

roomBrowserTest('a hunter whose device clock is 130 s fast plays a round', async ({ page: host, guest }) => {
    await setDeviceClockAhead(guest, 130_000);
    await beginExpedition(host, guest);

    await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
    await guest.getByRole('button', { name: 'Submit Plan' }).click();
    await expect(guest.getByText(/Plan locked/).first()).toBeVisible();
    await host.getByRole('button', { name: 'Submit Plan' }).click();

    await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
});

// The planning round lasts 60 s of server time, so this case waits one whole round; each device proves one direction.
roomBrowserTest(
    'a device 61 s slow and one 20 s fast both plan until the round ends on the server',
    async ({ page: host, guest }) => {
        roomBrowserTest.setTimeout(180_000);
        await setDeviceClockAhead(host, -61_000);
        await setDeviceClockAhead(guest, 20_000);
        const startedAtMs = await beginExpedition(host, guest);

        const ends = await Promise.all([host, guest].map(async (page) => {
            const review = page.getByRole('region', { name: 'Round review', exact: true });
            // The hunter whose plan arrives last goes straight to the review.
            await page.getByText(/Plan locked/).or(review).first().waitFor({ timeout: 90_000 });
            const planned = (performance.now() - startedAtMs) / 1_000;
            await review.waitFor({ timeout: 90_000 });
            return { planned, reviewed: (performance.now() - startedAtMs) / 1_000 };
        }));

        for (const { planned, reviewed } of ends) {
            expect(planned).toBeGreaterThan(50);
            expect(reviewed).toBeLessThan(70);
        }
    }
);

/** Returns when the Keeper started the expedition, so a page slow to show the round does not shift its start. */
async function beginExpedition(host: Page, guest: Page): Promise<number> {
    await registerRelicHunter(host, 'clock-keeper');
    await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(host);
    const roomId = readRoomId(await host.getByLabel('Room link', { exact: true }).inputValue());
    await registerRelicHunter(guest, 'clock-hunter');
    await guest.getByLabel('Room reference', { exact: true }).fill(roomId);
    await guest.getByRole('button', { name: 'Enter room', exact: true }).click();
    await waitForExpeditionScene(guest);
    await joinRelicHuntersWithKeeper(host, guest);
    const startedAtMs = performance.now();
    await host.locator('.lobby-begin-btn').click();
    return startedAtMs;
}

function readRoomId(link: string): string {
    const roomId = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
    if (!roomId) {
        throw new Error('Expected the created expedition room reference');
    }
    return roomId;
}
