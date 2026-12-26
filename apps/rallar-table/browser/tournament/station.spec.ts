import { expect, test, type Page } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function pairStation(page: Page, tablet: Page) {
    const code = await tablet.getByRole('region', { name: 'Station code' }).innerText();
    await page.getByLabel('Station code').fill(code);
    await page.getByRole('button', { name: 'Connect station', exact: true }).click();
    await expect(tablet.getByText('Waiting for a pairing')).toBeVisible();
    await expect(tablet.getByRole('heading', { name: 'Station 1' })).toBeVisible();
}

test('a tablet pairs without signing in, frees its slot on exit and loses access when revoked', async ({ browser, page }) => {
    const tablet = await browser.newPage();
    await tablet.goto('/');
    await tablet.getByRole('button', { name: 'Shared station' }).click({ timeout: 3000 });
    await createGameNight(page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByRole('button', { name: 'Pair station' }).click();
    await pairStation(page, tablet);
    await expect(tablet.getByText('Friday cup')).toBeVisible();
    await tablet.reload();
    await expect(tablet.getByText('Waiting for a pairing')).toBeVisible();
    await expect(tablet.getByRole('button', { name: /host|registration|claim|tournament night/i })).toHaveCount(0);
    let warning = '';
    tablet.once('dialog', async (dialog) => {
        warning = dialog.message();
        await dialog.accept();
    });
    await tablet.getByRole('button', { name: 'Exit station' }).click();
    await tablet.getByRole('button', { name: 'Shared station' }).click();
    await pairStation(page, tablet);
    expect(warning).toContain('replay');
    await page.getByRole('button', { name: 'Disconnect station 1' }).click();
    await expect(tablet.getByText('Station disconnected')).toBeVisible();
    await expect(tablet.getByText('Friday cup')).toHaveCount(0);
    await tablet.close();
});
