import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import {
    addPlayers,
    connectTablet,
    playAtStation,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test.beforeEach(async ({ page }) => {
    await createGameNight(page, 2, 'four-in-a-row');
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await addPlayers(page, ['Ari', 'Bo', 'Cal', 'Dee']);
    await expect(page.getByText(/3 matches/)).toBeVisible();
    await page.getByRole('button', { name: 'Lock draw' }).click();
});

test('four players complete a cup without a phone and leave the station clear between matches', async ({ browser, page }) => {
    test.setTimeout(90000);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    for (const slot of [1, 2, 3]) {
        await playAtStation(page, tablet, { slot, winner: 1 });
    }
    await expect(page.getByText('Champion · Ari')).toBeVisible();
    await tablet.close();
});

test('the host can cancel disconnecting an occupied station before replaying the match', async ({ browser, page }) => {
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await page.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    await readyTablet(tablet);
    const board = tablet.getByRole('group', { name: 'Four in a Row board' });
    await expect(board).toBeVisible();
    const disconnect = page.getByRole('button', { name: 'Disconnect station 1' });
    let warning = '';
    page.once('dialog', async (dialog) => {
        warning = dialog.message();
        await dialog.dismiss();
    });
    await disconnect.click();
    expect(warning).toContain('replay');
    await tablet.reload();
    await expect(board).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await disconnect.click();
    await expect(tablet.getByText('Station disconnected')).toBeVisible();
    await expect(page.getByText(/Match 1 · Attempt 2/)).toBeVisible();
    await tablet.close();
});
