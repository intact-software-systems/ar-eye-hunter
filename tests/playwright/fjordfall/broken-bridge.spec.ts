import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('fly a parcel across the broken bridge, deliver and replay', async ({ page, hasTouch }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Adventures', 'The Broken Bridge']) {
        await button(page, name).click();
    }
    await picture(page, 'bridge-choices');
    if (hasTouch) {
        await button(page, 'Use starter').click();
    }
    else {
        await button(page, 'Draw something new').click();
        await page.getByLabel('New drawing blocks').click();
        await button(page, 'Use drawing').click();
    }
    await button(page, 'Start adventure').click();
    const grip = button(page, 'Grip Parcel');
    const delivered = page.getByText('Parcel delivered!');
    await grip.click({ timeout: 20000 });
    const release = button(page, 'Deliver Parcel');
    await expect(release).toBeVisible();
    await picture(page, 'bridge');
    if (hasTouch) {
        await button(page, 'Forward').hover();
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    try {
        await expect(page.getByText('Over the gold platform')).toBeVisible({ timeout: 18000 });
    }
    finally {
        if (hasTouch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
    }
    await expect(delivered).toBeHidden();
    await release.click();
    await expect(delivered).toBeVisible();
    await picture(page, 'delivered');
    await button(page, 'Replay').click();
    await expect(grip).toBeVisible();
    await expect(delivered).toBeHidden();
});
