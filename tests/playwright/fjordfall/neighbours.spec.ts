import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('invite Bramble to the workshop beside a delivery line and hide residents', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Grasslands', 'Edit world', 'Build']) {
        await button(page, name).click();
    }
    for (const example of ['Add workshop', 'Add delivery line']) {
        await button(page, 'Landmarks').click();
        await button(page, 'Village').click();
        await button(page, example).click();
    }
    await expect(button(page, 'Parcel')).toBeVisible();
    await button(page, 'Enter world').click();
    const invite = button(page, 'Invite Bramble');
    await expect(invite).toBeInViewport({ ratio: 1 });
    await invite.click();
    await button(page, 'Sit on Seat').click();
    await picture(page, 'bench');
    await invite.click();
    await expect(button(page, 'Send Bramble home')).toBeVisible();
    await button(page, 'Walk through Door').click();
    await button(page, 'Play menu').click();
    await button(page, 'Hide residents').click();
    await button(page, 'Close').click();
    await expect(invite).toBeHidden();
    await expect(button(page, 'Edit world')).toBeVisible();
    await button(page, 'Play menu').click();
    await button(page, 'Show residents').click();
    await button(page, 'Close').click();
    await invite.click();
    await expect(button(page, 'Send Bramble home')).toHaveCount(0);
});

test('Race keeps the workshop but omits the delivery example while cargo is disabled', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Games', 'Race', 'Landmarks', 'Village']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Add workshop')).toBeVisible();
    await expect(button(page, 'Add delivery line')).toHaveCount(0);
});
