import { expect, test } from '@playwright/test';

import { readBoundingBox, readTextContent } from './board-browser.ts';

test('a solo player can draw, drop, reroll and return to a hand-picked board', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Surprise me' }).click();
    const objective = await readTextContent(page.locator('.heading p'));
    const title = await readTextContent(page.locator('h1'));
    await expect(page.locator('#challenge option:checked')).toHaveText(title);
    const canvas = await readBoundingBox(page.locator('#drawing'));
    await page.mouse.move(canvas.x + 80, canvas.y + 60);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 150, canvas.y + 85, { steps: 6 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.locator('#phase')).toHaveText('Under way');
    await page.getByRole('button', { name: 'Surprise me' }).click();
    await expect(page.locator('#phase')).toHaveText('Drawing');
    await expect(page.locator('#count')).toHaveText('0 shapes');
    await expect(page.locator('.heading p')).not.toHaveText(objective);
    await page.getByRole('combobox', { name: 'Challenge', exact: true }).selectOption('breakfast');
    await expect(page.locator('h1')).toHaveText('Breakfast Shift');
});
