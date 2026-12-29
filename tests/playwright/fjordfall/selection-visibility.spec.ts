import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

import { drawRecipe } from './drawings/draw-recipe.ts';
import { button, picture } from './studio-controls.ts';

async function createSwimmers(page: Page, first: string, second: string) {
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
        await name.fill(striped ? first : second);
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
}

test('Continue identifies the swimmer being steered before leaving play', async ({ page }) => {
    await createSwimmers(page, 'Pebble', 'Ripple');
    for (const action of ['Continue', 'Deselect', 'Pebble', 'Visit creation', 'Become fish', 'Home screen']) {
        await button(page, action).click();
    }
    const resume = button(page, 'Continue');
    await expect.soft(resume).toHaveAccessibleDescription('Resume · Fjordfall · Pebble', { timeout: 2000 });
    await expect.soft(resume.locator('path[fill="#cc4144"]')).toBeVisible({ timeout: 2000 });
    await resume.click();
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Return to shore').click();
    await button(page, 'Edit fish').click();
    await expect(page.getByLabel('Object name', { exact: true })).toHaveValue('Pebble');
});

test('Build shows the chosen swimmer when a namesake lives directly in front', async ({ page }) => {
    const name = 'Pebble the bright orange swimmer';
    await createSwimmers(page, name, name);
    await page.setViewportSize({ width: 320, height: 568 });
    const resume = button(page, 'Continue');
    await expect(resume).toHaveAccessibleDescription('Build · Fjordfall · ' + name + ' #2');
    const identity = resume.getByText(name + ' #2', { exact: true });
    const clipped = await identity.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect.soft(clipped, 'The number distinguishing the two swimmers must remain visible').toBe(false);
    await page.setViewportSize({ width: 480, height: 320 });
    const headingFits = await resume.evaluate((button) => {
        const label = button.querySelector(':scope > span')?.firstChild;
        if (label?.textContent !== 'Continue') {
            return false;
        }
        const range = document.createRange();
        range.selectNodeContents(label);
        const heading = range.getBoundingClientRect();
        const bounds = button.getBoundingClientRect();
        return heading.left >= bounds.left && heading.right <= bounds.right;
    });
    expect.soft(headingFits, 'Continue must fit inside the button in compact landscape').toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, 'My view of home').click();
    await expect(button(page, name + ' #2')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'My library').click();
    const library = page.getByRole('dialog', { name: 'My library' });
    await expect(library.getByRole('group', { name: name + ' #2 in Fjordfall' })).toBeVisible();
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
            await expect.soft(resume).toContainText(name + ' #1', { timeout: 2000 });
            await expect.soft(resume.locator('path[fill="#cc4144"]')).toBeVisible({ timeout: 2000 });
            await resume.click();
        }
    }
});
