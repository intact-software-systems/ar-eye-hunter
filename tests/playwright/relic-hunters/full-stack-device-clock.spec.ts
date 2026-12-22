import { expect } from '@playwright/test';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { joinRelicHuntersWithKeeper } from '../room-player-journey.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

for (const skewMs of [0, 61_000, 130_000]) {
    roomBrowserTest(
        `a hunter whose device clock is ${skewMs / 1000} s fast plays a round`,
        async ({ page: host, guest }) => {
            await guest.addInitScript((offsetMs) => {
                const systemNow = Date.now;
                Date.now = () => systemNow() + offsetMs;
            }, skewMs);
            await registerRelicHunter(host, 'clock-keeper');
            await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
            await waitForExpeditionScene(host);
            const roomId = readRoomId(await host.getByLabel('Room link', { exact: true }).inputValue());
            await registerRelicHunter(guest, 'clock-hunter');
            await guest.getByLabel('Room reference', { exact: true }).fill(roomId);
            await guest.getByRole('button', { name: 'Enter room', exact: true }).click();
            await waitForExpeditionScene(guest);
            await joinRelicHuntersWithKeeper(host, guest);
            await host.locator('.lobby-begin-btn').click();
            await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
            await host.getByRole('button', { name: 'Submit Plan' }).click();
            await guest.getByRole('button', { name: 'Submit Plan' }).click();
            await expect(guest.getByRole('region', { name: 'Round review', exact: true })).toBeVisible();
        }
    );
}

function readRoomId(link: string): string {
    const roomId = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
    if (!roomId) {
        throw new Error('Expected the created expedition room reference');
    }
    return roomId;
}
