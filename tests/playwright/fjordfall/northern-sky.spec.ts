import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('enter a clear night and watch the northern sky above the terrain', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && /WebGL|shader/i.test(message.text())) {
            errors.push(message.text());
        }
    });
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Landscape').click();
    await page.getByLabel('Landscape type').selectOption('Grasslands');
    await button(page, 'Create terrain').click();
    await page.getByRole('checkbox', { name: 'Night' }).check();
    await button(page, 'Details').click();
    await page.getByRole('combobox', { name: 'Day cycle', exact: true }).selectOption('2');
    await button(page, 'Done').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await picture(page, 'northern-sky');
    await page.getByRole('combobox', { name: 'Play speed' }).selectOption('0');
    await button(page, 'Photo mode').click();
    const lights = await page.getByLabel('Photo preview').evaluate((node: HTMLCanvasElement) => {
        const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, Math.floor(node.height * .25)).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] < 105 && pixels[i + 1] > 130 && pixels[i + 2] > 100) {
                count++;
            }
        }
        return count;
    });
    expect(lights).toBeGreaterThan(100);
    expect(errors).toEqual([]);
});
