import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { placeMask } from '../games/memory/place-mask.ts';
import { addPlayers, connectTablet, readyTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a station hands off the mask in private then switches to public ridge orders', async ({ page, browser }) => {
    test.setTimeout(240000);
    await createGameNight(page, 1, 'festival-faces');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const tablet = await browser.newPage();
    try {
        await pairDisplay(tv, page);
        await page.getByRole('button', { name: 'Tournament Night' }).click();
        await page.getByRole('button', { name: 'Open registration' }).click();
        await page.getByLabel('Tournament format').selectOption('round-robin');
        const alternate = page.getByLabel('Alternate games');
        await expect(alternate).toContainText('Festival Faces and Ridge Lines');
        await alternate.click();
        await expect(alternate).toBeChecked();
        await addPlayers(page, ['Ari', 'Bo', 'Cal']);
        await connectTablet(page, tablet);
        await expect(page.getByText(/about 35 minutes from start at 10 or 15/)).toBeVisible();
        await page.getByRole('button', { name: 'Lock draw' }).click();
        await page.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
        await readyTablet(tablet);
        for (let turn = 0; turn < 6; turn++) {
            const ready = tablet.getByRole('button', { name: 'Ready for turn · Seat ' + (turn % 2 + 1) });
            await ready.click();
            await expect(tv.getByRole('group', { name: 'Festival Faces board' })).toBeVisible();
            await expect(tv.getByRole('button', { name: 'Hide mask' })).toHaveCount(0);
            await tablet.getByRole('button', { name: 'Hide mask' }).click();
            await ready.click();
            await placeMask(tablet);
        }
        await expect(tv.getByText('Draw', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Call match 2 · Station 1' }).click();
        await readyTablet(tablet);
        await expect(tablet.getByRole('group', { name: 'Festival Faces board' })).toHaveCount(0);
        const ridge = tablet.getByRole('group', { name: 'Ridge Lines board' });
        for (let turn = 0; turn < 16; turn++) {
            const red = turn % 4 === 0 || turn % 4 === 3;
            await ridge.getByRole('button', { name: red ? /^Red camp/ : /^Blue camp/ }).first().click();
            await ridge.getByRole('button', { name: 'Send order' }).click();
            if (turn < 15) {
                await expect(tablet.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(turn + 1);
            }
        }
        await expect(tv.getByRole('group', { name: 'Ridge Lines board' })).toBeVisible();
        await expect(tv.getByText('Draw', { exact: true })).toBeVisible();
    }
    finally {
        await Promise.all([tv.close(), tablet.close()]);
    }
});
