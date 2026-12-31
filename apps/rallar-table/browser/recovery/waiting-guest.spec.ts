import { expect, test } from '@playwright/test';

import { createInvitation, register } from '../players.ts';

test('a waiting guest is back at its table by itself after one failed read of the room', async ({ browser }) => {
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const { link, code } = await createInvitation(host, /Ludo/, { count: 3 });
    await host.getByRole('button', { name: 'Ready' }).click();
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    const waiting = guest.getByText('Waiting for players · 2 of 3 ready');
    await expect(waiting).toBeVisible();
    // The page can be back before its "Reconnecting…" is seen, so the test follows the new table connection instead.
    const returned = guest.waitForEvent('websocket', (socket) => new URL(socket.url()).pathname === '/table-play');
    let failed = 0;
    await guest.route('**/api/state/**/groups/**', (route) => {
        if (route.request().method() !== 'GET' || failed > 0) {
            return route.fallback();
        }
        failed++;
        return route.fulfill({ status: 502, body: '' });
    });
    await returned;
    await expect(waiting).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Reconnect' })).toHaveCount(0);
    expect(failed).toBe(1);
    await guest.close();
    await host.close();
});
