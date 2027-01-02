import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { observeComputer } from './private-views.ts';

test.use({ viewport: { width: 320, height: 700 }, hasTouch: true });

for (const level of ['Beginner', 'Expert']) {
    for (
        const { game, seat, firstMove } of [
            { game: 'Battleship', seat: 'Gold' },
            { game: 'Dominoes', seat: 'Ivory' },
            { game: 'Backgammon', seat: 'Onyx' },
            { game: 'Chinese Checkers', seat: 'Ocean', firstMove: /^Coral · / },
            { game: 'Ludo', seat: 'Gold', firstMove: /^Ruby [1-6] · / },
            { game: 'Nine Men’s Morris', seat: 'Onyx', firstMove: /^[a-g][1-7]$/ },
            { game: 'Chess', seat: 'Black', firstMove: /^N?[a-h][34]$/ },
            { game: 'Shogi', seat: 'Gote', firstMove: /^[1-9][a-i][1-9][a-i]$/ },
            { game: 'Xiangqi', seat: 'Black', firstMove: /^[a-i][0-9][a-i][0-9]$/ },
            { game: 'Hnefatafl', seat: 'Defenders', firstMove: /^[a-k](?:1[01]|[1-9])–[a-k](?:1[01]|[1-9])$/ },
            { game: '9×9 Go', seat: 'White', firstMove: /^Black · [A-HJ][1-9]$/ },
            { game: '13×13 Go', seat: 'White', firstMove: /^Black · [A-HJ-N](?:1[0-3]|[1-9])$/ },
            { game: '19×19 Go', seat: 'White', firstMove: /^Black · [A-HJ-T](?:1[0-9]|[1-9])$/ }
        ]
    ) {
        test(`${game} remembers the second seat and plays against the ${level} computer`, async ({ page }) => {
            await observeComputer(page);
            await chooseDifficulty(page, game, level);
            await page.getByRole('button', { name: seat, exact: true }).tap();
            await page.getByRole('button', { name: /Start game/ }).tap();
            await expect(page.getByText(`Computer (${level})`)).toBeVisible();
            const history = page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
            const humanTurn = page.getByText('Your turn', { exact: true });
            if (firstMove) {
                await expect(history.first()).toHaveText(firstMove);
            }
            else if (game === 'Backgammon') {
                // An empty history on Onyx's turn means Onyx won the opening roll.
                await expect(humanTurn).toBeVisible();
                const onyxStarts = await history.count() === 0;
                if (onyxStarts) {
                    await playBackgammonTurn(page);
                }
                await expect(history.nth(onyxStarts ? 1 : 0)).toHaveText(/^[1-6]-[1-6] /);
            }
            else if (game === 'Battleship') {
                await page.getByRole('button', { name: 'Deploy fleet' }).tap();
                await expect(history).toHaveText([
                    'Navy deployed',
                    'Gold deployed',
                    /^Navy [A-J](?:10|[1-9]) · (Hit|Miss)$/
                ]);
            }
            else {
                await expect(page.getByRole('group', { name: 'Chain' }).getByRole('img')).toBeVisible();
            }
            await expect(humanTurn).toBeVisible();
            const request = await page.locator('body').getAttribute('data-computer');
            expect(JSON.parse(request ?? 'null')).toMatchObject({ level });

            await reopenSavedSetup(page, game, level);
            await expect(page.getByRole('button', { name: seat, pressed: true })).toBeVisible();
        });
    }

    for (
        const { game, opening } of [
            { game: 'Hex', opening: ['D6'] },
            { game: 'Black Hole', opening: ['A1'] },
            { game: 'Checkers', opening: ['a3', 'b4'] },
            { game: 'Reversi', opening: ['c4'] },
            { game: 'Mancala', opening: ['Pit 3,', 'Pit 1,'] },
            { game: 'Four in a Row', opening: ['Column 4'] }
        ]
    ) {
        test(`${game} fits five levels on a phone and remembers a game against ${level}`, async ({ page }) => {
            await chooseDifficulty(page, game, level);
            await page.getByRole('button', { name: /Start game/ }).tap();
            await expect(page.getByText(`Computer (${level})`)).toBeVisible();
            const board = page.getByRole('group', { name: game + ' board' });
            for (const point of opening) {
                await board.getByRole('button', { name: new RegExp('^' + point + ' ') }).tap();
            }
            const history = page.getByRole('listitem');
            if (game === 'Mancala') {
                // Pit 3 earns a second sow, and the worker can earn bonus turns too.
                await expect(history.nth(2)).toHaveText(/^Pit (?:[789]|1[012])$/);
            }
            else {
                await expect(history).toHaveCount(2);
            }
            await expect(page.getByText('Your turn', { exact: true })).toBeVisible();

            await reopenSavedSetup(page, game, level);
        });
    }
}

async function chooseDifficulty(page: Page, game: string, level: string) {
    await page.goto('/');
    await page.getByRole('region', { name: 'All games' }).getByText(game, { exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Medium', pressed: true })).toBeVisible();
    await page.getByRole('heading', { name: 'Difficulty' }).evaluate((heading) => heading.scrollIntoView());
    for (const name of ['Beginner', 'Easy', 'Medium', 'Hard', 'Expert']) {
        const choice = page.getByRole('button', { name, exact: true });
        await expect(choice).toBeInViewport({ ratio: 1 });
        await expect(choice).toHaveText(name);
        expect(await choice.evaluate((button) => button.scrollWidth - button.clientWidth), name).toBe(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole('button', { name: level }).tap();
}

async function playBackgammonTurn(page: Page) {
    const available = page.getByRole('button', { name: / available$/ }).first();
    if (await page.getByRole('button', { name: 'Pass available' }).isVisible()) {
        await available.press('Enter');
        return;
    }
    do {
        await available.press('Enter');
        await available.press('Enter');
    }
    while (await page.getByRole('button', { name: 'Reset turn' }).isVisible());
}

async function reopenSavedSetup(page: Page, game: string, level: string) {
    await page.reload();
    const recent = page.getByRole('region', { name: 'Play again' });
    await recent.getByRole('link', { name: game, exact: true }).tap();
    await expect(page.getByRole('button', { name: level, pressed: true })).toBeVisible();
}
