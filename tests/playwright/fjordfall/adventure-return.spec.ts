import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function start(page: Page, ride: string) {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, ride).click();
    await expect(button(page, 'Play menu')).toBeVisible();
}

async function returnFromHome(page: Page) {
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
    await expect(button(page, 'Play menu')).toBeVisible();
}

for (const ride of ['Rescue in a car', 'The Lost Lighthouse by boat']) {
    test(ride + ' keeps the pickup when returning from Home', async ({ page, hasTouch }) => {
        await start(page, ride);
        const progress = page.getByText(/Quest [12] \/ 3/);
        if (hasTouch) {
            await button(page, 'Gas').hover();
            await page.mouse.down();
        }
        else {
            await page.keyboard.down('w');
        }
        await expect(progress).toBeVisible();
        if (hasTouch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
        await returnFromHome(page);
        await expect(progress).toBeVisible();
        await picture(page, 'resumed');
        await button(page, 'Play menu').click();
        await button(page, 'Reset').click();
        await expect(page.getByText(/Quest 0 \/ 3/)).toBeVisible();
    });
}

test('Broken Bridge keeps the gripped parcel across repeated visits to Home', async ({ page }) => {
    await start(page, 'The Broken Bridge by plane');
    await button(page, 'Grip Parcel').click();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await returnFromHome(page);
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await returnFromHome(page);
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await button(page, 'Home screen').click();
    await expect(button(page, 'Continue')).toContainText('The Broken Bridge');
    await expect(button(page, 'Open The Broken Bridge')).toHaveCount(0);
    await button(page, 'Continue').click();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
});

test('Home stops the Rescue clock and does not carry held input back to the car', async ({ page }) => {
    await start(page, 'Rescue in a car');
    const clock = page.getByText(/^· \d+s$/);
    await expect(clock).toHaveText(/· 8[0-7]s/, { timeout: 15000 });
    const before = Number((await clock.innerText()).match(/\d+/)?.[0]);
    await button(page, 'Home screen').click();
    const resume = button(page, 'Continue');
    await expect(resume).toContainText('Resume 0/3');
    await picture(page, 'clock');
    await page.keyboard.down('w');
    // Spend longer on Home than the allowed one second of simulation drift.
    await page.waitForTimeout(2500);
    await resume.click();
    await expect(clock).toBeVisible();
    const after = Number((await clock.innerText()).match(/\d+/)?.[0]);
    expect(after).toBeLessThanOrEqual(before);
    expect(after).toBeGreaterThanOrEqual(before - 1);
    await expect(clock).not.toHaveText('· ' + after + 's');
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
    await page.keyboard.up('w');
});

test('leaving an adventure for another project drops the suspended run', async ({ page }) => {
    await start(page, 'The Broken Bridge by plane');
    await button(page, 'Grip Parcel').click();
    await expect(button(page, 'Deliver Parcel')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'New world').click();
    await button(page, 'Home screen').click();
    await expect(button(page, 'Continue')).not.toContainText('Resume');
    await button(page, 'Open The Broken Bridge').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Grip Parcel')).toBeVisible();
});
