import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('light menus and high contrast tools follow the player without recolouring paint', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const appearance = page.getByLabel('Interface theme');
    await expect(appearance).toHaveValue('Dark', { timeout: 2000 });
    await appearance.selectOption('Light');
    await expect(page.getByText('Theme saved on this device.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(247, 251, 255)');
    await expect(appearance).toHaveCSS('color', 'rgb(16, 38, 57)');
    await picture(page, 'light-settings');
    await button(page, 'Close').click();
    await page.reload();
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    const header = page.locator('header');
    await expect(header).toHaveCSS('background-color', 'rgb(247, 251, 255)');
    const swatch = page.getByRole('button', { name: /^Colour #/ }).first();
    const ink = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.getByLabel('Drawing canvas').click();
    await picture(page, 'light-draw');
    await openEditorSettings(page);
    await expect(appearance).toHaveValue('Light');

    await button(page, 'Reset touch controls').click();
    await expect(page.getByText('Touch controls saved on this device.')).toBeVisible();
    await expect(appearance).toHaveValue('Light');
    await appearance.selectOption('High contrast');
    await expect(page.getByText('Theme saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await expect(header).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(swatch).toHaveCSS('background-color', ink);
    await expect(button(page, 'Pencil')).toHaveCSS('color', 'rgb(255, 239, 76)');
    await button(page, 'Pencil').press('ArrowRight');
    await expect(button(page, 'Pencil')).toBeFocused();
    await expect(button(page, 'Pencil')).toHaveCSS('outline-width', '4px');
    await expect(button(page, 'Pencil')).toHaveCSS('outline-offset', '-4px', { timeout: 1500 });
    await picture(page, 'contrast-draw');
    await page.reload();
    await expect(header).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await button(page, 'Make 3D').press('Enter');
    const paint = button(page, 'Paint');
    await paint.press('Space');
    await expect(paint).toHaveAttribute('aria-pressed', 'true');
    await expect(paint).toHaveCSS('color', 'rgb(255, 239, 76)');
    await expect(paint).toHaveCSS('outline-width', '4px');
    await expect(swatch).toHaveCSS('background-color', ink);
    await expect(button(page, 'Bring to life')).toBeInViewport({ ratio: 1 });
    await picture(page, 'contrast-create');
    const file = await worldFile(page);
    expect(file.world.sketch.grid.filter(Boolean)).toHaveLength(1);
});

test('theme works for this session even if storage fails', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-controls')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('Light', { timeout: 2500 });
    await expect(page.getByText('Could not save. This theme lasts for this session.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(247, 251, 255)');
});

test('keep the light theme readable from the trout workshop through release and play', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('Light');
    await expect(page.getByText('Theme saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await picture(page, 'light-create');
    await button(page, 'Bring to life').click();
    await button(page, 'Swim').click();
    await button(page, 'Pause preview').click();
    await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(247, 251, 255)');
    await picture(page, 'light-swim');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await picture(page, 'light-shore');
    await button(page, 'Edit world').click();
    await openEditorSettings(page);
    await page.getByLabel('Interface theme').selectOption('Dark');
    await expect(page.getByText('Theme saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await expect(page.locator('header')).toHaveCSS('background-color', 'rgba(18, 28, 38, 0.96)');
});

test('high contrast makes the movement stick visible against bright water', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('High contrast');
    await expect(page.getByText('Theme saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Explore lagoon').click();
    const stick = button(page, 'Movement stick');
    await expect(stick).toHaveCSS('background-color', 'rgb(0, 0, 0)', { timeout: 2000 });
    await expect(stick.locator('span').first()).toHaveCSS('background-color', 'rgb(255, 239, 76)');
    await picture(page, 'contrast-lagoon');
});
