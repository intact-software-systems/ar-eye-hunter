import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('undo a whole workshop and return offline to a customised village with residents hidden', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    for (const name of ['Grasslands', 'Edit world', 'Build', 'Landmarks']) {
        await button(page, name).click();
    }
    const village = button(page, 'Village');
    await expect(village).toBeInViewport({ ratio: 1 });
    await village.click();
    const add = button(page, 'Add workshop');
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.click();
    const wheel = button(page, 'Waterwheel');
    await expect(wheel).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 0', exact: true })).toBeVisible();
    await button(page, 'Redo').click();
    await expect(wheel).toBeVisible();

    await button(page, 'Door').click();
    await button(page, 'Shape').click();
    const name = page.getByLabel('Object name');
    await name.fill('Front door');
    await name.press('Enter');
    await expect(button(page, 'Front door')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    const saved = await worldFile(page);
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    const reopened = await worldFile(page);
    expect(reopened.world.objects).toEqual(saved.world.objects);
    expect(reopened.world.objects.find((item) => item.name === 'Waterwheel')?.parts).toMatchObject([
        { ability: 'Automatic', clip: { name: 'Motor', loop: true } }
    ]);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeVisible();
    await button(page, 'Close').click();
    await picture(page, 'offline-workshop');
    const door = button(page, 'Interact with Front door');
    await page.keyboard.down('w');
    try {
        await door.click({ timeout: 18000 });
        await expect(button(page, 'Actions for Window')).toBeVisible({ timeout: 12000 });
    }
    finally {
        await page.keyboard.up('w');
    }
});
