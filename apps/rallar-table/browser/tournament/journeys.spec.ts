import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { addPlayers, connectTablet, readyTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (const [game, name] of [['stigespill', 'Stigespill Classic'], ['sugoroku', 'Sugoroku']] as const) {
    test(name + ' league alternates with Checkers and plays at a shared station', async ({ page, browser }) => {
        test.setTimeout(180000);
        await createGameNight(page, 1, game);
        await expect(page.getByRole('button', { name: 'Pair TV' })).toBeVisible({ timeout: 60000 });
        const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        await pairDisplay(tv, page);
        await page.getByRole('button', { name: 'Tournament Night' }).click();
        await page.getByRole('button', { name: 'Open registration' }).click();
        await page.getByLabel('Tournament format').selectOption('round-robin');
        const alternate = page.getByLabel('Alternate games');
        await expect(alternate).toContainText(name + ' and Checkers');
        await alternate.click();
        await expect(alternate).toBeChecked();
        await addPlayers(page, ['Ari', 'Bo', 'Cal']);
        const tablet = await browser.newPage();
        await connectTablet(page, tablet);
        await expect(page.getByText(/about 35 minutes from start at 10 or 15/)).toBeVisible();
        await page.getByRole('button', { name: 'Lock draw' }).click();
        await expect(page.getByText(name + ' results')).toBeVisible();
        await page.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
        const board = tablet.getByRole('group', { name: name + ' board' });
        await expect(board).toHaveCount(0);
        await readyTablet(tablet);
        await board.getByRole('button', { name: 'Roll die' }).click();
        if (game === 'sugoroku') {
            await board.getByRole('button', { name: /River →/ }).click();
        }
        await expect(tablet.getByText('to move · Seat 2')).toBeVisible();
        const progress = game === 'sugoroku' ? /^Red [1-6]$/ : /^Red (1|2|23|4|5|6)$/;
        await expect(board.getByText(progress)).toBeVisible();
        const moves = tablet.getByRole('list', { name: 'Moves' }).getByRole('listitem');
        if (game === 'sugoroku') {
            await expect(moves).toHaveText([/^Red rolled [1-6]$/, /^Red took River → [1-6]$/]);
        }
        else {
            await expect(moves).toHaveText([/^Red rolled [1-6] · 0 → [1-6]( ↑ 23)?$/]);
        }
        const roll = await moves.last().innerText();
        await expect(page.getByRole('list', { name: 'Moves' })).toContainText(roll);
        await expect(tv.getByText(roll)).toBeInViewport({ ratio: 1 });
        await expect(tv.getByRole('group', { name: name + ' board' })).toBeInViewport({ ratio: 1 });
        await board.getByRole('button', { name: 'Roll die' }).click();
        if (game === 'sugoroku') {
            await board.getByRole('button', { name: /River →/ }).click();
        }
        await expect(tablet.getByText('to move · Seat 1')).toBeVisible();
        if (game === 'sugoroku') {
            await expect(moves.last()).toHaveText(/^Blue took River → [1-6]$/);
        }
        else {
            await expect(moves).toHaveText([roll, /^Blue rolled [1-6] · 0 →/]);
        }
        await Promise.all([tablet.close(), tv.close()]);
    });
}
