import { expect, test } from '@playwright/test';

import { meet, prepareSecondFriend } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

test('a familiar visitor shows a favourite once on an offline return', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page, 'Pebble');
    await button(page, 'Tricks').click();
    await page.getByLabel('Trick name').fill('Ripple');
    for (const name of ['Hop', 'Teach trick', 'Show Ripple', 'Show Ripple']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Play Ripple again?')).toBeEnabled();
    await button(page, 'Back').click();
    await prepareSecondFriend(page);
    for (const name of ['Meet companion', 'My companion', 'My friends', 'Come along', 'My friends', 'Introduce']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/First meeting/)).toBeVisible();
    await expect(button(page, 'Join in')).toBeVisible({ timeout: 25000 });
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const name of ['My companion', 'My friends', 'Come along', 'My friends', 'Come along', 'Close']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Friends again/)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/shows Ripple/)).toBeVisible({ timeout: 12000 });
    await picture(page, 'favourite');
    await expect(page.getByText(/answers/)).toBeVisible({ timeout: 8000 });
    await expect(button(page, 'Join in')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('img', { name: 'Stage idea' })).toBeVisible({ timeout: 1500 });
    await picture(page, 'invitation');
    await button(page, 'No thanks').click();
    await expect(button(page, 'Draw here')).toHaveCount(0);
    await button(page, 'My companion').click();
    await button(page, 'Tricks').click();
    await expect(button(page, 'Play Ripple again?')).toBeVisible();
});
