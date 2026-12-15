import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('walk a hand-drawn boot and recover its painted legs offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Bring to life').click();
    await picture(page, 'motion-choices');
    await button(page, 'Walk').click();
    await button(page, 'Berry').click();
    await picture(page, 'walk-preview');
    await button(page, 'Choose world').click();
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Start walking').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await picture(page, 'walking');
    await page.keyboard.up('w');
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible({ timeout: 20000 });
    await picture(page, 'stopped');

    await button(page, 'Edit world').click();
    const model = (await worldFile(page)).world.objects[0];
    expect(model.sketch.grid).toEqual(original.grid);
    expect(model.travelDesign).toMatchObject({ gait: { kind: 'Walk', tint: 0xff3399 } });

    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects[0]).toEqual(model);
});
