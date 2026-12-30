import { expect, test, type Page } from '@playwright/test';

import { play, startTable } from '../players.ts';

/** A device that slept: its clock is ahead of the page's measured server time, so the page ends its connection (D1199). */
async function sleepDevice(page: Page) {
    const ended = page.waitForEvent('websocket', (socket) => new URL(socket.url()).pathname.startsWith('/api/ws/'));
    await page.evaluate(() => {
        const now = Date.now.bind(Date);
        Date.now = () => now() + 3000;
    });
    await ended;
}

/** A move made while the other player is still coming back is refused with "Move not sent", so the player makes it again. */
async function playAfterReturn(page: Page, path: string[], moves: number) {
    await expect(async () => {
        if (await page.getByRole('listitem').count() < moves) {
            await play(page, path);
        }
        await expect(page.getByRole('listitem')).toHaveCount(moves, { timeout: 2000 });
    }).toPass({ timeout: 25000 });
}

test('a two-player table goes on by itself after the guest and then the host lost the connection', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await sleepDevice(guest);
    await playAfterReturn(guest, ['b6', 'a5'], 2);
    await expect(host.getByRole('listitem')).toHaveCount(2);
    await sleepDevice(host);
    await playAfterReturn(host, ['b2', 'a3'], 3);
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveCount(3);
        await expect(page.getByRole('button', { name: 'Reconnect' })).toHaveCount(0);
    }
    await guest.close();
    await host.close();
});
