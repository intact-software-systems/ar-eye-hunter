import { expect, test, type Page } from '@playwright/test';

import { play } from '../players.ts';
import { admit, copyInvitation } from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function choose(page: Page, game: string, table: number) {
    await page.getByRole('button', { name: 'Play ' + game, exact: true }).click();
    await expect(page.getByText('Your seat is ready at Table ' + table + ' · ' + game)).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

test('Hex fills before Checkers, both reconnect and only a released table changes games', async ({ page, browser }) => {
    test.setTimeout(300000);
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Alex');
    await page.getByLabel('Two tables').check();
    await page.getByLabel('Game at Table 2').selectOption('hex');
    await page.getByRole('button', { name: /^Create/ }).click();
    const link = await copyInvitation(page);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage();
    await admit(bea, link, 'Bea');
    await admit(cam, link, 'Cam');
    await admit(dani, link, 'Dani');
    await choose(bea, 'Hex', 2);
    await choose(cam, 'Hex', 2);
    await choose(page, 'Checkers', 1);
    await choose(dani, 'Checkers', 1);
    await play(bea, ['A1']);
    await play(page, ['c3', 'd4']);
    for (const player of [cam, dani]) {
        await player.reload();
        await player.getByRole('button', { name: 'Resume seat' }).click();
        await expect(player.getByText('Your turn')).toBeVisible();
    }
    await play(cam, ['K1']);
    const second = page.getByRole('region', { name: 'Table 2' });
    await second.getByRole('button', { name: 'Release table' }).click();
    await second.getByLabel('Next game').selectOption('checkers');
    await second.getByRole('button', { name: 'Confirm release' }).click();
    await expect(second.getByText('Table 2 · Checkers')).toBeVisible();
    await expect(bea.getByRole('group', { name: 'Hex board' })).toBeHidden();
    await play(dani, ['f6', 'e5']);
    await expect(page.getByText('Your turn')).toBeVisible();
});
