import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    changePlaySpeed,
    drawBoot
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test.use({ reducedMotion: 'reduce' });

test('a saved porch lantern warms the grass in front of the companion home at night', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Close').click();
    await button(page, 'Build').click();
    await button(page, 'Landscape').click();
    await page.getByLabel('Landscape type').selectOption('Fjordfall');
    await button(page, 'Create terrain').click();
    await page.getByRole('checkbox', { name: 'Night' }).check();
    await button(page, 'Done').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Change world',
            'Fjordfall · 0 objects',
            'Move forward',
            'Move forward',
            'Move forward',
            'Meet companion',
            'My companion',
            'Decorate house',
            'Save home',
            'Send home',
            'Close'
        ]
    ) {
        await button(page, name).click();
    }

    const empty = await readGrassWarmthAfterReentry(page);
    await button(page, 'My companion').click();
    await button(page, 'Decorate house').click();
    await page.getByLabel('Right side').selectOption('Lantern');
    await button(page, 'Save home').click();
    await button(page, 'Close').click();
    const lit = await readGrassWarmthAfterReentry(page);
    expect(lit - empty).toBeGreaterThan(5);
});

async function readGrassWarmthAfterReentry(page: Page) {
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    const warmth = await page.getByLabel('Photo preview').evaluate((canvas: HTMLCanvasElement) => {
        // The camera has a fixed vertical field of view. Sample below the right porch edge, clear of the lantern.
        const { width, height } = canvas;
        const pixels = canvas.getContext('2d')!.getImageData(
            width / 2 + height * .06,
            height * .58,
            height * .12,
            height * .08
        ).data;
        let sum = 0;
        for (let index = 0; index < pixels.length; index += 4) {
            sum += pixels[index] - pixels[index + 2];
        }
        return sum / (pixels.length / 4);
    });
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    return warmth;
}
