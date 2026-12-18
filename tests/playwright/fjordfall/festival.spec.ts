import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('rehearse a trick and watch the parade in its own offline world', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await button(page, 'Start drawing').click();
    await button(page, 'Home screen').click();
    await button(page, 'Choose world').click();
    await button(page, 'Festival of Inventions').click();
    expect((await page.getByLabel('Festival event').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await button(page, 'Add Spin').click();
    await button(page, 'Perform').click();
    await expect(page.getByRole('status').filter({ hasText: 'Spin' })).toBeVisible();
    await button(page, 'Stop show').click();
    await picture(page, 'rehearsal');
    await page.getByLabel('Festival event').selectOption('Great Flying Parade');
    await page.getByLabel('Flight width').fill('5');
    await button(page, 'Watch parade').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.route.some((point) => point.x === 5)).toBe(true);
});
