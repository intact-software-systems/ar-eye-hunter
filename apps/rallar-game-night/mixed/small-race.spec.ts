import { expect, test } from '@playwright/test';

import { join } from '../browser/evening.ts';
import { startBeaconCourt } from './beacon.ts';

test('a two-person kana court can reopen after an outage and closes with the evening', async ({ page, browser }) => {
    await page.goto('/');
    await page.getByLabel('Display name').fill('Alex');
    await page.getByLabel('Course').selectOption('ja-kana');
    await page.getByLabel('Racers').selectOption('2');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByText('Invite players').click();
    const guest = await browser.newPage();
    try {
        await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
        await expect(guest.getByRole('region', { name: 'Table 4' })).toContainText('日本語 · かな');
        await startBeaconCourt([page, guest]);
        await guest.route('**/api/games/**', (route) => route.abort());
        await expect(guest.getByText(/Connection lost/)).toBeVisible();
        await guest.unroute('**/api/games/**');
        await expect(guest.getByText(/Connection lost/)).toHaveCount(0);
        await page.getByRole('link', { name: 'Return to Game Night' }).click();
        await page.getByRole('button', { name: 'Close Game Night' }).click();
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await expect(guest.getByText(/Checking your seat/)).toBeVisible();
        await expect(guest.getByTestId('beacon-target')).toHaveCount(0);
    }
    finally {
        await guest.close();
    }
});
