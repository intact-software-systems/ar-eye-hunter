import { expect, test } from '@playwright/test';

import { installPageVisibility, setPageVisibility } from '../../../tests/playwright/page-visibility.ts';
import { RoomSocketInterruption } from '../../../tests/playwright/room-socket-interruption.ts';
import { host, join, takeSeat } from './evening.ts';

test('a lobby shows a seat taken after its tab was hidden for a moment', async ({ browser, page }) => {
    const guest = await browser.newPage();
    await guest.addInitScript(installPageVisibility);
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await setPageVisibility(guest, 'hidden');
    await setPageVisibility(guest, 'visible');
    await takeSeat(page, 'Checkers');
    await expect(guest.getByText('1 of 2 seats taken')).toBeVisible();
    await takeSeat(guest, 'Checkers');
    await expect(page.getByText('2 of 2 seats taken')).toBeVisible();
    await guest.close();
});

test('a lobby keeps its place over a cut, and an action pressed meanwhile is sent once', async ({ browser, page }) => {
    const guest = await browser.newPage();
    const room = await RoomSocketInterruption.install(guest);
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await room.disconnect();
    await guest.getByRole('button', { name: 'Play Checkers' }).click();
    await expect(guest.getByText(/No connection to the room right now/)).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Reconnect' })).toHaveCount(0);
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await room.reconnect();
    await expect(guest.getByText(/No connection to the room right now/)).toHaveCount(0);
    await guest.getByRole('button', { name: 'Retry joining the queue' }).click();
    await guest.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('1 of 2 seats taken')).toBeVisible();
    await guest.close();
});
