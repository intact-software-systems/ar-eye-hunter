import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('sketch a lagoon, paint a snowy ridge and keep both layers when creating a world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await page.getByLabel('Landscape type').selectOption('Blank world');
    await button(page, 'Draw map').click({ timeout: 2500 });
    const canvas = page.getByLabel('Paint world map');
    const rect = (await canvas.boundingBox())!;
    const point = (x: number, y: number) => ({ x: (x + .5) * rect.width / 64, y: (y + .5) * rect.height / 64 });
    await button(page, 'Water').click();
    await page.getByLabel('Map tool').selectOption('Fill');
    await canvas.click({ position: point(6, 6) });
    await button(page, 'Land').click();
    await page.getByLabel('Map tool').selectOption('Brush');
    await page.getByLabel('Brush width').selectOption('9');
    const a = point(25, 32), b = point(50, 32);
    await page.mouse.move(rect.x + a.x, rect.y + a.y);
    await page.mouse.down();
    await page.mouse.move(rect.x + b.x, rect.y + b.y, { steps: 8 });
    await page.mouse.up();
    for (const [x, y] of [[47, 29], [43, 26], [39, 24], [34, 23], [20, 40], [17, 43], [54, 45]]) {
        await canvas.click({ position: point(x, y) });
    }
    await button(page, 'Hills').click();
    await page.getByLabel('Brush width').selectOption('5');
    for (const [x, y] of [[42, 31], [39, 32], [36, 32], [40, 26]]) {
        await canvas.click({ position: point(x, y) });
    }
    await button(page, 'Mountain').click();
    await page.getByLabel('Brush width').selectOption('3');
    await canvas.click({ position: point(39, 32) });
    await button(page, 'Biomes').click();
    await button(page, 'Tundra').click();
    await canvas.click({ position: point(39, 32) });
    await button(page, 'Undo stroke').click();
    await button(page, 'Redo stroke').click();
    await expect(button(page, 'Preview in 3D')).toBeInViewport({ ratio: .98 });
    await expect.soft(button(page, 'Biomes')).toBeInViewport({ ratio: .98, timeout: 1000 });
    await picture(page, 'paint-map');
    await button(page, 'Preview in 3D').click();
    async function expectPeak() {
        await expect(page.getByRole('region', { name: 'Landscape preview' })).toHaveAttribute('aria-busy', 'false', {
            timeout: 15000
        });
        const image = await page.getByLabel('World preview', { exact: true }).screenshot();
        const peak = await page.evaluate(async (bytes) => {
            const bitmap = new Image();
            bitmap.src = 'data:image/png;base64,' + bytes;
            await bitmap.decode();
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(bitmap, 0, 0);
            const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
            let snow = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i] > 195 && pixels[i + 1] > 200 && pixels[i + 2] > 210) {
                    snow++;
                }
            }
            return snow;
        }, image.toString('base64'));
        expect(peak).toBeGreaterThan(50);
    }
    await expectPeak();
    await picture(page, 'map-preview');
    await page.getByLabel('World size').selectOption('2000');
    await expectPeak();
    await button(page, 'View start').click();
    await expect(button(page, 'View last stroke')).toBeVisible();
    await button(page, 'Draw map').click();
    await button(page, 'Water').click();
    await canvas.click({ position: point(39, 32) });
    await button(page, 'Cancel map').click();
    await button(page, 'Create world').click();
    const { world } = await worldFile(page);
    const map = world.terrain?.generation?.map;
    expect(map?.relief[28 * 64 + 21]).toBe(1);
    expect(map?.relief[0]).toBe(1);
    expect(map?.relief[32 * 64 + 29]).toBe(2);
    expect(map?.relief[32 * 64 + 39]).toBe(4);
    expect(map?.biomes[32 * 64 + 39]).toBe(3);
});

test('paint with arrows and space and undo a whole stroke without losing the underlying terrain', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await button(page, 'Draw map').click({ timeout: 2500 });
    const canvas = page.getByLabel('Paint world map');
    await button(page, 'Hills').click();
    await canvas.press('ArrowRight');
    const footprint = page.getByRole('img', { name: 'Brush footprint' });
    await expect(footprint.locator('rect')).toHaveCount(13, { timeout: 1400 });
    await page.getByLabel('Brush width').selectOption('3');
    await expect(footprint.locator('rect')).toHaveCount(5);
    await picture(page, 'map-brush');
    await canvas.press('Space');
    await button(page, 'Back to worlds').click();
    await button(page, 'Design your world').click();
    await expect(button(page, 'Undo stroke')).toBeEnabled({ timeout: 1200 });
    await button(page, 'Undo stroke').click();
    await expect(button(page, 'Undo stroke')).toBeDisabled();
    await button(page, 'Redo stroke').click();
    await button(page, 'Preview in 3D').click();
    await button(page, 'Create world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.generation?.map?.relief[32 * 64 + 33]).toBe(3);
});
