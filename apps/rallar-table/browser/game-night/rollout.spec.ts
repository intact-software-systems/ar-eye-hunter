import { expect, test } from '@playwright/test';

import { prepareDevice } from './alerts/prepare-device.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a host can still offer two human tables when creation choices are rolled back independently', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    const games = page.getByRole('combobox', { name: 'Game', exact: true });
    const extra = process.env.VITE_TABLE_EXTRA_GAMES !== 'false';
    await expect(games.getByRole('option')).toHaveText(
        extra ? ['Checkers', 'Battleship', 'Hex', 'Reversi', 'Four in a Row'] : ['Checkers', 'Battleship']
    );
    if (extra) {
        await games.selectOption('four-in-a-row');
        await expect(page.getByRole('checkbox', { name: '30 seconds per turn' }))
            .toHaveCount(process.env.VITE_TABLE_CLOCK === 'false' ? 0 : 1);
    }
    await page.getByRole('checkbox', { name: 'Two tables' }).check();
    await expect(page.getByRole('checkbox', { name: 'Computer at Table 2' }))
        .toHaveCount(process.env.VITE_TABLE_MIXED === 'false' ? 0 : 1);
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(page.getByRole('region', { name: 'Table 2', exact: true })).toBeVisible();
});

test('rolling back guest options preserves transfer recovery and explicit seating', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'granted');
    await openInvitation(page, await copyInvitation(host));
    await expect(page.getByLabel('Transfer code', { exact: true })).toBeEnabled();
    await join(page, 'Bea');
    await expectVisitor(page);

    const standings = process.env.VITE_TABLE_STANDINGS === 'false' ? 0 : 1;
    await expect(page.getByRole('button', { name: 'TV view' })).toHaveCount(standings);
    await expect(page.getByRole('button', { name: 'Evening standings' })).toHaveCount(standings);
    await expect(page.getByText(/Checking table alerts/)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Notify me when my table is ready' }))
        .toHaveCount(process.env.VITE_TABLE_ALERTS === 'false' ? 0 : 1);

    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Get transfer code' }))
        .toHaveCount(process.env.VITE_TABLE_TRANSFER === 'false' ? 0 : 1);
    await page.getByRole('button', { name: 'Cancel transfer' }).click();
    await expect(page.getByText('Transfer cancelled.')).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await host.close();
});
