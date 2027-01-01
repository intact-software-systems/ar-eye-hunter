import { expect, test } from '@playwright/test';

import { catalogue, playerCounts } from '../../src/catalogue.ts';
import { checkersTitle } from '../players.ts';

const games = {
    Checkers: [2],
    'Black Hole': [2],
    'Nine Men’s Morris': [2],
    Reversi: [2],
    'Four in a Row': [2],
    Chess: [2],
    Hnefatafl: [2],
    Backgammon: [2],
    Mancala: [2],
    Ludo: [2, 3, 4],
    'Stigespill Classic': [2, 3, 4],
    'Stigespill Tactical': [2, 3, 4],
    Sugoroku: [2, 3, 4],
    'Harbor Tiles': [2, 3, 4],
    'Festival Faces': [2, 3, 4],
    'Ridge Lines': [2, 3, 4],
    'Night Market': [2, 3, 4],
    Waypoints: [2, 3, 4],
    'Lantern Case': [2, 3, 4],
    'Word Ferries': [2, 3, 4],
    'Signal Runs': [2, 3, 4],
    'Mist Patrol': [2],
    'Chinese Checkers': [2, 3, 4, 6],
    Battleship: [2],
    Dominoes: [2],
    '9×9 Go': [2],
    Hex: [2],
    Shogi: [2],
    '13×13 Go': [2],
    Xiangqi: [2],
    '19×19 Go': [2]
};

test('every catalogue game and legal player count has a Same Screen case', () => {
    expect(catalogue.map((game) => game.name).sort()).toEqual(Object.keys(games).sort());
    expect(Object.fromEntries(catalogue.map((game) => [game.name, playerCounts(game)]))).toEqual(games);
});

test.use({ viewport: { width: 320, height: 700 }, hasTouch: true, serviceWorkers: 'block' });

for (const [game, counts] of Object.entries(games)) {
    for (const count of counts) {
        test(game + ' starts offline for ' + count + ' players', async ({ page }) => {
            await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.abort());
            await page.routeWebSocket(/.*/, () => {});
            await page.goto('/');
            const title = game === 'Checkers' ? checkersTitle : new RegExp(game);
            await page.getByRole('button', { name: title }).tap();
            await page.getByRole('button', { name: 'Same Screen', exact: true }).tap();
            if (counts.length > 1) {
                await page.getByRole('button', { name: count + ' players' }).tap();
            }
            for (const layout of ['Tabletop', 'Couch', 'Pass and play']) {
                await test.step(layout, async () => {
                    await expect(page.getByRole('textbox')).toHaveCount(count);
                    await page.getByRole('button', { name: layout, exact: true }).tap();
                    const facing = page.getByLabel('Face the active player');
                    if (count === 2 && layout === 'Pass and play') {
                        await expect(facing).toBeVisible();
                        await expect(facing).not.toBeChecked();
                    }
                    else {
                        await expect(facing).toHaveCount(0);
                    }
                    await page.getByRole('button', { name: /Start game/ }).tap();

                    if (
                        game === 'Mist Patrol' || game === 'Festival Faces' || game === 'Waypoints' ||
                        game === 'Lantern Case' || game === 'Word Ferries' || game === 'Signal Runs' ||
                        game === 'Battleship' || game === 'Dominoes'
                    ) {
                        await page.getByRole('button', { name: /^Ready/ }).tap();
                    }
                    await expect(page.getByRole('status')).toContainText(/Player [12]’s turn/);
                    await expect(page.getByRole('button', { name: layout, pressed: true })).toBeVisible();
                    const board = game === 'Battleship'
                        ? 'Your fleet'
                        : game.endsWith(' Go')
                        ? 'Go board'
                        : game + ' board';
                    const opening = page.getByRole('group', { name: board }).getByRole('button', { disabled: false })
                        .first();
                    await opening.tap({ trial: true });
                    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
                    await page.getByRole('button', { name: 'Back', exact: true }).tap();
                    await page.getByRole('button', { name: 'Leave', exact: true }).tap();
                });
            }
        });
    }
}

test('a phone loads a far game picture only when its card comes near', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const pictures = page.getByRole('region', { name: 'All games' }).locator('img');
    const isLoaded = (picture: HTMLImageElement) => picture.complete && picture.naturalWidth > 0;
    await expect.poll(() => pictures.first().evaluate(isLoaded)).toBe(true);
    expect(await pictures.last().evaluate(isLoaded)).toBe(false);
    await pictures.last().scrollIntoViewIfNeeded();
    await expect.poll(() => pictures.last().evaluate(isLoaded)).toBe(true);
});
