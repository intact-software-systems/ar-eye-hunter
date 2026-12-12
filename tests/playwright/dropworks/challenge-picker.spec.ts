import { expect, test } from '@playwright/test';

import { drawBoardPath, type BoardPoint } from './board-browser.ts';

interface SolvedRound {
    readonly title: string;
    readonly path: readonly BoardPoint[];
    readonly win: string;
}

const rounds: readonly SolvedRound[] = [
    {
        title: 'Last Mail Across',
        path: [[5, 3.7], [11, 3.7]],
        win: 'The mail made it across!'
    },
    {
        title: 'Marble Midway',
        path: [[4.65, 4.65], [8.85, 4.02]],
        win: 'Both marbles made the finish!'
    },
    {
        title: 'Night Train',
        path: [[9.9, 5.15], [9.88, 6.3], [9.15, 6.35], [9.12, 4.1]],
        win: 'The suitcase stayed on the rack!'
    },
    {
        title: 'Breakfast Shift',
        path: [[3.65, 5], [4.05, 4.87], [7.7, 3.51], [10.3, 2.54]],
        win: 'Breakfast is served!'
    },
    {
        title: 'Pottery Shop',
        path: [[9.2, 6.7], [9.7, 6.9], [9.7, 6.58], [9.2, 6.7]],
        win: 'Shutter closed. Vase safe!'
    }
];

for (const round of rounds) {
    test(round.title + ' can be solved with a freehand stroke and revisited', async ({ page }) => {
        await page.goto('/');
        const picker = page.getByRole('combobox', { name: 'Challenge', exact: true });
        await picker.selectOption({ label: round.title });
        await expect(page.getByRole('heading', { name: round.title })).toBeVisible();
        await drawBoardPath(page, round.path, 4);
        await page.getByRole('button', { name: 'Drop shapes' }).click();
        await expect(page.getByText(round.win, { exact: true })).toBeVisible({ timeout: 18000 });
        await picker.selectOption('drawbridge');
        await expect(page.getByText('0 shapes', { exact: true })).toBeVisible();
        await picker.selectOption({ label: round.title });
        await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Drop shapes' })).toBeEnabled();
    });
}

test('the ferry crossing can be retried with a short ramp after exceeding its ink allowance', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('combobox', { name: 'Challenge', exact: true }).selectOption('ferry');
    await drawBoardPath(page, [[4, 5], [13.5, 3]], 4);
    await expect(page.locator('#count')).toContainText('over budget');
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.locator('#outcome')).toContainText('Too much ink');
    await page.getByRole('button', { name: 'Edit & retry' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await drawBoardPath(page, [[3.9, 4.95], [7, 2.6]], 4);
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.locator('#outcome')).toHaveText('The ferry mail reached the far dock!', { timeout: 25000 });
});
