import { expect, test } from '@playwright/test';

import { button, drawInQuickWorld } from './studio-controls.ts';

test('open Fjordfall and recover a saved drawing without secure-context APIs', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'locks', { value: undefined });
    });

    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Highlands');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();

    await page.reload();
    await button(page, 'More tools').click();
    await expect(button(page, 'Clear')).toBeVisible();
    await expect(button(page, 'Worlds')).toContainText('Highlands');
});
