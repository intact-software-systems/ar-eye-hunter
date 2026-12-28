import { expect, test, type Page } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

async function meetCourier(page: Page) {
    await meet(page, 'Pebble');
    for (
        const name of [
            'Decorate house',
            'Save home',
            'My friends',
            'Make another friend',
            'Make 3D',
            'Bring to life',
            'Make a friend'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Companion name').fill('River');
    await button(page, 'Change world').click();
    await button(page, 'Fjordfall · 1 object').click();
    for (const name of ['Meet companion', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
}

test('deliver to a friend at home, pause and finish the route offline', async ({ page }) => {
    await meetCourier(page);
    await picture(page, 'friends');
    const post = button(page, 'Post route');
    await expect(post).toBeEnabled({ timeout: 2000 });
    await post.click();
    const recipient = button(page, 'Deliver to Pebble');
    await expect(recipient).toBeInViewport({ ratio: 1, timeout: 2000 });
    await picture(page, 'recipients');
    await recipient.click();
    await expect(button(page, 'Pause deliveries')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Close').click();
    await picture(page, 'parcel');
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await button(page, 'Pause deliveries').click();
    await expect(button(page, 'Resume deliveries')).toBeEnabled();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'My friends', 'Resume deliveries']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Pause deliveries')).toBeEnabled();
    await expect(page.getByText('Post to Pebble', { exact: true })).toBeVisible();
    await picture(page, 'delivering');
    await button(page, 'End route').click();
    await expect(post).toBeEnabled();
});
