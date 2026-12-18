import { expect, test, type Page } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

async function reopenCabin(page: Page) {
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Decorate house']) {
        await button(page, name).click();
    }
}

test('keep the bed and chair on their chosen sides and swap them offline', async ({ page }) => {
    await meet(page, 'Pebble');
    await button(page, 'Decorate house').click();
    const left = page.getByLabel('Left side');
    const right = page.getByLabel('Right side');
    await expect(left.getByRole('option', { name: /^(Bed|Chair)$/ })).toHaveCount(2);
    await left.selectOption('Bed');
    await right.selectOption('Chair');
    await picture(page, 'bed-and-chair');
    await button(page, 'Save home').click();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await button(page, 'Close').click();
    await picture(page, 'resting');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await reopenCabin(page);
    await expect(left).toHaveValue('Bed');
    await expect(right).toHaveValue('Chair');
    await left.selectOption('Chair');
    await right.selectOption('Bed');
    await picture(page, 'swapped');
    await button(page, 'Save home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await reopenCabin(page);
    await expect(left).toHaveValue('Chair');
    await expect(right).toHaveValue('Bed');
    await button(page, 'Back').click();
    await button(page, 'Close').click();
    // Reload starts facing the bridge. Look left at Pebble's cabin.
    await page.mouse.move(295, 150);
    await page.mouse.down();
    await page.mouse.move(45, 160, { steps: 8 });
    await page.mouse.up();
    await picture(page, 'resting-after-swap');
});
