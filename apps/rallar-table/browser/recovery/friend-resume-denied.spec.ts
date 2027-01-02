import { expect, test } from '@playwright/test';

import { startTable } from '../players.ts';

test('a deleted room or revoked presence clears the saved table and leaves friend play usable', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();

    await guest.route('**/groups/*', (route) => route.fulfill({ status: 404 }));
    await host.route('**/groups/*/sessions/*/requests/*', (route) => route.fulfill({ status: 403 }));
    await Promise.all([guest.reload(), host.reload()]);
    for (const page of [guest, host]) {
        await expect(page.getByRole('alert')).toHaveText(
            'Cannot resume this table. It was ended, or its time is over.'
        );
        await expect(page.getByRole('button', { name: 'Join table' })).toBeEnabled();
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
        await page.close();
    }
});
