import { expect, test } from '@playwright/test';

import { checkersTitle } from './players.ts';

test.use({ viewport: { width: 320, height: 700 }, hasTouch: true });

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
    for (const level of ['Beginner', 'Expert']) {
        test(`${game} fits five levels on a phone and remembers a game against ${level}`, async ({ page }) => {
            await page.goto('/');
            await page.getByRole('button', { name: game === 'Checkers' ? checkersTitle : game }).tap();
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

            await page.reload();
            const recent = page.getByRole('region', { name: 'Play again' });
            await recent.getByRole('link', { name: game }).tap();
            await expect(page.getByRole('button', { name: level, pressed: true })).toBeVisible();
        });
    }
}
