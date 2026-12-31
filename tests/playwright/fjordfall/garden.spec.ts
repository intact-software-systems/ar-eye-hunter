import { expect, test, type Page } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

async function seeGarden(page: Page, stage: 'Sprout' | 'Bloom') {
    await expect(page.getByText(stage, { exact: true })).toBeVisible();
    await expect(button(page, 'Remove plant')).toBeEnabled();
    await picture(page, stage + '-controls');
    await button(page, 'Back').click();
    await button(page, 'Close').click();
    await picture(page, stage);
}

test('grow a flower without a cabin and remove it offline', async ({ page }) => {
    await meet(page, 'Pebble');
    await button(page, 'My friends').click();
    const plant = button(page, 'Plant a seed');
    const water = button(page, 'Water');
    await expect(plant).toBeEnabled({ timeout: 2000 });
    await plant.click();
    await seeGarden(page, 'Sprout');
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await water.click();
    await expect(page.getByText('Bud', { exact: true })).toBeVisible();
    await water.click();
    await seeGarden(page, 'Bloom');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Bloom', { exact: true })).toBeVisible();
    await button(page, 'Remove plant').click();
    await expect(plant).toBeEnabled();
    await expect(water).toHaveCount(0);
});
