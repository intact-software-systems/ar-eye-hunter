import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('enter full screen at Home, leave from Worlds and follow browser exits', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await picture(page, 'screen-mode');
    const enter = button(page, 'Full screen');
    const exit = button(page, 'Exit full screen');
    if (!await page.evaluate(() => document.fullscreenEnabled)) {
        await expect(page.getByText('Full screen is unavailable in this browser.')).toBeVisible();
        await expect(enter).toHaveCount(0);
        return;
    }
    await enter.click({ timeout: 2000 });
    await expect(exit).toBeVisible();
    expect(await page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await openEditorSettings(page);
    await exit.click();
    await expect(enter).toBeVisible();
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
    await enter.click();
    await expect(exit).toBeVisible();
    await page.evaluate(() => document.exitFullscreen());
    await expect(enter).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Draw mine').click();
    await page.getByLabel('Drawing canvas').click();
    await expect(button(page, 'Undo')).toBeEnabled();
});

async function denyFullScreen(page: Page) {
    await page.addInitScript(() => {
        Object.defineProperty(document, 'fullscreenEnabled', { value: true });
        Element.prototype.requestFullscreen = async () => {
            throw new TypeError('blocked');
        };
    });
}

test('explain a denied request and keep Settings usable', async ({ page }) => {
    await denyFullScreen(page);
    await page.goto('/');
    await button(page, 'Settings').click();
    await button(page, 'Full screen').click({ timeout: 2000 });
    await expect(page.getByText('Could not enter full screen. You can keep playing here.')).toBeVisible();
    await expect(button(page, 'Full screen')).toBeEnabled();
    await button(page, 'Close').click();
    await expect(button(page, 'Start drawing')).toBeVisible();
});

test('a denied full screen request does not leave an old warning when returning to Worlds', async ({ page }) => {
    await denyFullScreen(page);
    await page.goto('/#studio');
    await openEditorSettings(page);
    await button(page, 'Full screen').click();
    const failure = page.getByText('Could not enter full screen. You can keep playing here.');
    await expect(failure).toBeVisible();
    await button(page, 'Close').click();
    await openEditorSettings(page);
    await expect(failure).toHaveCount(0, { timeout: 1500 });
});
