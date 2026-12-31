import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, picture } from './studio-controls.ts';

test('returning players see Rescue before saved worlds and can filter straight to saves', async ({ page }) => {
    await page.goto('/#studio');
    for (let index = 0; index < 5; index++) {
        await button(page, 'Worlds').click();
        await button(page, 'New world').click();
        await expect(button(page, 'Saved')).toBeVisible();
    }
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await page.reload();

    const rescue = button(page, 'Rescue in a car');
    const saved = page.getByRole('region', { name: 'My worlds' });
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await button(page, 'Choose world').click();
        await expect(button(page, 'All worlds')).toHaveAttribute('aria-pressed', 'true');
        await picture(page, 'returning-' + width);
        await expect.soft(rescue).toBeInViewport({ ratio: 1 });
        await expect(button(page, 'My worlds')).toBeInViewport({ ratio: 1 });
        await button(page, 'My worlds').click();
        await expect(rescue).toBeHidden();
        await expect(saved).toBeInViewport();
        await button(page, 'All worlds').click();
        await button(page, 'Worlds').click();
        await expect(rescue).toBeHidden();
        await expect(saved).toBeInViewport();
        await button(page, 'Close').click();
    }
});

test('choose a ready car in three actions from Home and drive the Rescue quest', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Choose my ride for Rescue').click();
    const ready = button(page, 'Start with Car');
    await expect(ready).toBeInViewport({ ratio: 1 });
    await picture(page, 'ready-car');
    await ready.click();
    await expect(button(page, 'Exit Car')).toBeVisible();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Stranded trout/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/Quest [12] \/ 3|solo won/)).toBeVisible();
    await page.keyboard.up('w');
});

test('a refused ready ride leaves setup available and Cancel returns to the chosen mission', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    const choose = button(page, 'Choose my ride for The Lost Lighthouse');
    await choose.click();
    const ready = button(page, 'Start with Boat');
    await expect(ready).toBeEnabled();
    await page.evaluate(holdWorldSave, false);
    await ready.press('Enter');
    const chooser = page.getByRole('dialog', { name: 'Adventures' });
    await expect(chooser.getByRole('status')).toHaveText('Saving…');
    await expect(ready).toBeDisabled();
    await expect(button(page, 'Cancel')).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(chooser).toBeVisible();
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(chooser.getByRole('alert')).toContainText(/storage/i);
    await expect(ready).toBeEnabled();
    await expect(ready).toBeFocused();
    await button(page, 'Customise starter').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeHidden();
    await expect(button(page, 'Start adventure')).toBeEnabled();
    await button(page, 'Cancel').click();
    await expect(choose).toBeFocused();
});
