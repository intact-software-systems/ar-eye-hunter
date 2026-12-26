import { expect, test } from '@playwright/test';

import { checkersTitle } from './players.ts';
test('place a stone by keyboard and play the computer from both seats', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Morris/ }).click();
    await page.getByText('How to play').click();
    await expect(page.getByText(/fly/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Hard' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: /Morris board/ });
    await expect(board.getByRole('button')).toHaveCount(24);
    await expect(page.locator('canvas')).toBeVisible();
    await board.getByRole('button', { name: /^a7 / }).press('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(board.getByRole('button', { name: /^a7 Ivory/ })).toBeVisible();
    await expect(board.getByRole('button', { name: / Onyx/ })).toHaveCount(1);
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByText('Confirm resignation').click();
    await page.getByText('Rematch').click();
    await expect(page.getByText('You · Onyx')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: 'Game library' }).click();
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByRole('button', { name: /^c3 red/ })).toBeVisible();
});
