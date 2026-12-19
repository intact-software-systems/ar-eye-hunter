import { expect, test } from '@playwright/test';
import { button } from './studio-controls.ts';

test('return from swimming and placement without losing the drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Bring to life' });
    await expect(dialog.getByRole('button', { name: 'Back', exact: true })).toBeInViewport({ ratio: .98 });
    await page.goBack();
    await expect(button(page, 'Make a friend')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await button(page, 'Build').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Make 3D')).toBeVisible();
});

test('go straight from paper to a parked preview and resume it offline', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Place drawing').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Make 3D')).toBeVisible();
    await button(page, 'Build').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Home screen').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('button', { name: /^Continue/ }).first().click();
    await expect(button(page, 'Place')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Bring to life')).toBeVisible();
});
