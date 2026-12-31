import { expect, test, type Page } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import { placeMask } from '../games/memory/place-mask.ts';
import { addPlayers, connectTablet, readyTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (
    const [game, first, second] of [['festival-faces', 'Festival Faces', 'Ridge Lines'], [
        'night-market',
        'Night Market',
        'Waypoints'
    ], ['lantern-case', 'Lantern Case', 'Word Ferries']] as const
) {
    test(first + ' league finishes with a station and alternates with ' + second, async ({ page, browser }) => {
        test.setTimeout(240000);
        await createGameNight(page, 1, game);
        await expect(page.getByRole('button', { name: 'Pair TV' })).toBeVisible({ timeout: 60000 });
        const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        const tablet = await browser.newPage();
        try {
            await pairDisplay(tv, page);
            await page.getByRole('button', { name: 'Tournament Night' }).click();
            await page.getByRole('button', { name: 'Open registration' }).click();
            await page.getByLabel('Tournament format').selectOption('round-robin');
            const alternate = page.getByLabel('Alternate games');
            await expect(alternate).toContainText(first + ' and ' + second);
            await alternate.click();
            await expect(alternate).toBeChecked();
            await addPlayers(page, ['Ari', 'Bo', 'Cal']);
            await connectTablet(page, tablet);
            await expect(
                page.getByText(
                    game === 'festival-faces'
                        ? /about 35 minutes from start at 10 or 15/
                        : /about 45 minutes from start at 15/
                )
            ).toBeVisible();
            await page.getByRole('button', { name: 'Lock draw' }).click();
            for (const [index, title] of [first, second, first].entries()) {
                await page.getByRole('button', { name: 'Call match ' + (index + 1) + ' · Station 1' }).click();
                await readyTablet(tablet);
                await playToDraw(tablet, tv, title);
                for (const screen of [tablet, tv]) {
                    const table = screen.getByRole('region', { name: 'Table 1', exact: true });
                    await expect(table.getByRole('group', { name: title + ' board' })).toBeVisible();
                    await expect(table.getByText('Draw', { exact: true })).toBeVisible();
                }
            }
            await expect(page.getByRole('heading', { name: 'Joint champions · Ari, Bo, Cal' })).toBeVisible();
            const standings = page.getByRole('table', { name: 'Championship points' });
            await expect(standings.getByRole('cell', { name: '1', exact: true })).toHaveCount(3);
            await expect(page.getByRole('button', { name: /Call match/ })).toHaveCount(0);
        }
        finally {
            await Promise.all([tv.close(), tablet.close()]);
        }
    });
}
async function playToDraw(tablet: Page, tv: Page, title: string) {
    if (title === 'Festival Faces') {
        for (let turn = 0; turn < 6; turn++) {
            const ready = tablet.getByRole('button', { name: 'Ready for turn · Seat ' + (turn % 2 + 1) });
            await ready.click();
            await expect(tv.getByRole('group', { name: 'Festival Faces board' })).toBeVisible();
            await expect(tv.getByRole('button', { name: 'Hide mask' })).toHaveCount(0);
            await tablet.getByRole('button', { name: 'Hide mask' }).click();
            await ready.click();
            await placeMask(tablet);
        }
        return;
    }
    if (title === 'Ridge Lines') {
        const ridge = tablet.getByRole('group', { name: 'Ridge Lines board' });
        for (let turn = 0; turn < 16; turn++) {
            const red = turn % 4 === 0 || turn % 4 === 3;
            await ridge.getByRole('button', { name: red ? /^Red camp/ : /^Blue camp/ }).first().click();
            await ridge.getByRole('button', { name: 'Send order' }).click();
            if (turn < 15) {
                await expect(tablet.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(turn + 1);
            }
        }
        return;
    }
    if (title === 'Night Market') {
        for (let turn = 0; turn < 12; turn++) {
            await tablet.getByRole('button', { name: 'Restock' }).click();
            if (turn < 11) {
                await expect(tablet.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(turn + 1);
            }
        }
        return;
    }
    const count = title === 'Waypoints' ? 16 : title === 'Lantern Case' ? 2 : 12;
    for (let turn = 0; turn < count; turn++) {
        await tablet.getByRole('button', { name: 'Ready for turn · Seat ' + (turn % 2 + 1) }).click();
        if (title === 'Lantern Case') {
            for (const name of ['Jun', 'Mill', 'Bell', 'Seal conclusion']) {
                await tablet.getByRole('button', { name, exact: true }).click();
            }
        }
        else {
            await tablet.getByRole('button', { name: title === 'Waypoints' ? /^Rest at inn/ : /Pass crossing/ })
                .click();
        }
    }
}
