import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('transform a driving boot in place and land it again', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Bring to life',
            'Drive',
            'Berry',
            'Wings and wheels',
            'Choose world',
            'Fjordfall · 0 objects',
            'Start driving'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Take flight')).toBeInViewport({ ratio: 1 });
    await picture(page, 'wheels');
    await button(page, 'Take flight').click();
    await expect(button(page, 'Land')).toBeInViewport({ ratio: 1 });
    const height = page.getByLabel('Height above ground');
    await expect(height).toHaveText('4.0 m');
    await picture(page, 'wings');
    await button(page, 'Exit Creation 1').click();
    await expect(page.getByText('Land before getting out.', { exact: true })).toBeVisible();
    await button(page, 'Land').click();
    await expect(height).toHaveText('0.0 m');
    await expect(button(page, 'Take flight')).toBeVisible();
    await button(page, 'Exit Creation 1').click();
    await expect(button(page, 'Take flight')).toHaveCount(0);
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].abilities?.enabled).toEqual(expect.arrayContaining(['Drive', 'Fly']));
    expect(world.objects[0].travelDesign).toMatchObject({
        wheels: { tint: 0xff3399 },
        wings: { asset: 'feather-wing' }
    });
});

test('keep a flying trout with wheels as one reversible edit', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Fly',
            'Wings and wheels',
            'Keep for later',
            'Undo',
            'Bring to life',
            'Fly'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Wings and wheels')).toBeVisible();
    for (const name of ['Cancel', 'Redo', 'Bring to life', 'Fly']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Wings and wheels · Take flight/)).toBeVisible();
});
