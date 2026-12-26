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

test('switch a walking trout to a slower crawl without losing the drawing', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Walk').click();
    await button(page, 'Berry').click();
    await button(page, 'Keep for later').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Crawl').click();
    await button(page, 'Aqua').click();
    await button(page, 'Keep for later').click();
    await button(page, 'Undo').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Walk').click();
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel').click();
    await button(page, 'Redo').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Crawl').click();
    await expect(button(page, 'Aqua')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'crawl-preview');
    await button(page, 'Choose world').click();
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Start crawling').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    if (hasTouch) {
        await expect(button(page, 'Forward')).toBeVisible();
    }
    await page.keyboard.down('w');
    await expect(page.getByText('7 km/h', { exact: true })).toBeVisible({ timeout: 15000 });
    await picture(page, 'crawling');
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    const model = (await worldFile(page)).world.objects[0];
    expect(model.sketch.grid).toEqual(original.grid);
    expect(model.travelDesign).toMatchObject({ gait: { kind: 'Crawl', tint: 0x41e3d1 } });
});

test('crawl to victory in Rescue and change the placed ride to Walk', async ({ page, hasTouch }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Adventures', 'Rescue', 'Use starter', 'Crawl']) {
        await button(page, name).click();
    }
    await picture(page, 'rescue-crawl');
    await button(page, 'Start adventure').click();
    await expect(button(page, 'Exit Car')).toBeVisible();
    if (hasTouch) {
        const forward = button(page, 'Forward');
        await expect(forward).toBeInViewport({ ratio: 1 });
        await forward.hover();
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    await expect(page.getByText('Trout rescued!')).toBeVisible({ timeout: 35000 });
    if (hasTouch) {
        await page.mouse.up();
    }
    else {
        await page.keyboard.up('w');
    }
    await picture(page, 'crawl-rescued');

    await button(page, 'Edit world').click();
    await button(page, 'Car').click();
    await button(page, 'Drive').click();
    await expect(button(page, 'Crawl')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'ground-choices');
    for (const name of ['Wheels', 'Walk', 'Crawl']) {
        await expect.poll(() =>
            button(page, name).evaluate((choice) => {
                const { left, top, width, height } = choice.getBoundingClientRect();
                return choice.contains(document.elementFromPoint(left + width / 2, top + height / 2));
            }), { message: name + ' should be ready to tap when Drive opens' }).toBe(true);
    }
    await button(page, 'Walk').click();
    await picture(page, 'edit-ground');
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const car = world.objects.find((item) => item.name === 'Car');
    expect(car?.travelDesign?.gait?.kind).toBe('Walk');
});

test('removing proposed wheels in Parts restores painted legs and keeps wings', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Parts',
            'Wings',
            'Berry',
            'Keep Fly',
            'Bring to life',
            'Crawl',
            'Aqua',
            'Keep for later',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, name).click();
    }
    const original = (await worldFile(page)).world.objects[0].travelDesign;
    expect(original).toMatchObject({ gait: { kind: 'Crawl', tint: 0x41e3d1 }, wings: { tint: 0xff3399 } });
    for (
        const name of [
            'Close',
            'Build tools',
            'Edit creation',
            'Parts',
            'Wheels',
            'Remove wheels',
            'Keep Drive',
            'Apply changes'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    expect((await worldFile(page)).world.objects[0].travelDesign).toEqual(original);
});
