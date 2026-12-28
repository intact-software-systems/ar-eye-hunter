import { expect, test } from '@playwright/test';

import { play, startTable } from '../players.ts';

test('friends keep the same Four in a Row match when the guest and then the host reload', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);

    await play(host, ['Column 4']);
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await guest.reload();
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await play(guest, ['Column 3']);

    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await host.reload();
    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await play(host, ['Column 5']);

    for (const player of [host, guest]) {
        await expect(player.getByRole('listitem')).toHaveText(['4', '3', '5']);
    }
    await host.getByRole('button', { name: 'Game library' }).click();
    const library = host.getByRole('heading', { name: 'Game library' });
    await expect(library).toBeVisible();
    await host.reload();
    await expect(library).toBeVisible();

    await guest.close();
    await host.close();
});
