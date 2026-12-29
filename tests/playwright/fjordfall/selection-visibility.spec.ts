import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { drawRecipe } from './drawings/draw-recipe.ts';
import { button, picture } from './studio-controls.ts';

test('Build shows the chosen swimmer when a namesake lives directly in front', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (const striped of [true, false]) {
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        if (striped) {
            await drawRecipe(page, 'stripe', [[3, 'Brush', [32, 26, 32, 38]]]);
        }
        await button(page, 'Make 3D').click();
        const name = page.getByLabel('Object name', { exact: true });
        await name.fill('Pebble');
        await name.press('Enter');
        await button(page, 'Play in world').click();
        await button(page, 'Swim now').click();
        await button(page, 'Dive').waitFor();
        if (striped) {
            await button(page, 'Draw').click();
        }
    }
    await button(page, 'Home screen').click();
    await page.reload();
    const resume = button(page, 'Continue');
    await expect.soft(resume).toHaveAccessibleDescription('Build · Fjordfall · Pebble · 2', { timeout: 2000 });
    await button(page, 'My library').click();
    const library = page.getByRole('dialog', { name: 'My library' });
    await expect.soft(library.getByRole('group', { name: 'Pebble · 2 in Fjordfall' })).toBeVisible({ timeout: 2000 });
    await library.getByRole('button', { name: 'Close', exact: true }).click();
    await resume.click();
    for (const index of [0, 1]) {
        await button(page, 'Deselect').click();
        await page.getByRole('button', { name: /Pebble/ }).nth(index).click();
        await button(page, 'Edit creation').waitFor();
        await picture(page, 'pebble-' + index);
        const canvas = page.getByLabel('Fjordfall landscape');
        const frame = await canvas.screenshot({ scale: 'css' });
        // Check the flank inside the selection box, including the lower half below the focus point.
        const { width, height } = await sharp(frame).metadata();
        const center = { left: Math.floor(width / 2) - 90, top: Math.floor(height / 2) - 56, width: 180, height: 112 };
        const rgb = await sharp(frame).extract(center).removeAlpha().raw().toBuffer();
        let stripe = 0, orange = 0;
        for (let i = 0; i < rgb.length; i += 3) {
            if (rgb[i] > 190 && rgb[i + 1] < 90 && rgb[i + 2] > 48) {
                stripe++;
            }
            if (rgb[i] > 210 && rgb[i + 1] > 100 && rgb[i + 2] < 100) {
                orange++;
            }
        }
        expect(orange).toBeGreaterThan(500);
        expect.soft(stripe > 200, 'red stripe pixels ' + stripe).toBe(index === 0);
        if (index === 0) {
            await button(page, 'Home screen').click();
            await expect.soft(resume).toContainText('Pebble · 1', { timeout: 2000 });
            await expect.soft(resume.locator('path[fill="#cc4144"]')).toBeVisible({ timeout: 2000 });
            await resume.click();
        }
    }
});
