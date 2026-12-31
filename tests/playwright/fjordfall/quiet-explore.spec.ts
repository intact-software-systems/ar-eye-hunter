import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';

test('explore without editing tools then return at the same vehicle', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    for (const name of ['Drive', 'Keep ability', 'Enter world', 'Play menu']) {
        await button(page, name).click();
    }
    const menu = page.getByRole('dialog', { name: 'Play menu' });
    await picture(page, 'play-menu');
    await expect(button(page, 'Reset')).toBeInViewport({ ratio: .98, timeout: 500 });
    await expect(button(page, 'Quiet view')).toBeInViewport({ ratio: .99, timeout: 1200 });
    expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(390);
    await button(page, 'Quiet view').click();
    await expect(menu).toBeHidden();
    const returning = button(page, 'Show tools');
    await expect(returning).toBeFocused();
    for (const name of ['Edit world', 'Quick build', 'Map', 'Draw', 'Show controls', 'Hide controls']) {
        await expect(button(page, name)).toBeHidden();
    }
    await picture(page, 'quiet');
    await button(page, 'Drive Creation 1').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Exit Creation 1')).toBeInViewport({ ratio: .98 });
    await expect(returning).toBeInViewport({ ratio: .98 });
    await picture(page, 'drive');
    await returning.click();
    await expect(button(page, 'Play menu')).toBeFocused();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Exit Creation 1').click();
    await expect(button(page, 'Quick build')).toBeVisible();
});

test('peek at an adventure hint without covering the route or steering', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Rescue in a car').click();
    const task = page.getByText(/Quest 0 \/ 3/);
    const help = page.getByText(/Come straight ahead and pick me up/);
    for (const [width, height] of [[320, 568], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await expect(task).toBeVisible();
        await task.click();
        await expect(help).toBeInViewport({ ratio: .98 });
        await picture(page, 'rescue-' + width);
        await expect.soft(page.getByText('Hide hint', { exact: true })).toBeVisible({ timeout: 400 });
        expect.soft((await help.boundingBox())!.y + (await help.boundingBox())!.height).toBeLessThan(height / 2);
        if (hasTouch) {
            await button(page, 'Gas').click({ trial: true });
        }
        await task.click();
        await expect(help).toBeHidden();
        await expect(page.getByText('Show hint', { exact: true })).toBeVisible({ timeout: 400 });
    }
});
