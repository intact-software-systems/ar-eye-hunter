import { expect, test } from '@playwright/test';

import { checkersTitle } from './players.ts';

test.use({ viewport: { width: 320, height: 700 }, hasTouch: true });

for (
    const { game, opening } of [
        { game: 'Hex', opening: ['D6'] },
        { game: 'Black Hole', opening: ['A1'] },
        { game: 'Checkers', opening: ['a3', 'b4'] },
        { game: 'Reversi', opening: ['c4'] },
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
            await expect(page.getByRole('listitem')).toHaveCount(2);
            await expect(page.getByText('Your turn', { exact: true })).toBeVisible();

            await page.reload();
            const recent = page.getByRole('region', { name: 'Play again' });
            await recent.getByRole('link', { name: game }).tap();
            await expect(page.getByRole('button', { name: level, pressed: true })).toBeVisible();
        });
    }
}

test('Mancala keeps its three computer levels', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Mancala' }).tap();
    for (const name of ['Easy', 'Medium', 'Hard']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /Beginner|Expert/ })).toHaveCount(0);
});
