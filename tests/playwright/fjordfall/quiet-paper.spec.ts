import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('the first stroke keeps Fill under the same fingertip when Wake up appears', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const fill = button(page, 'Fill');
    const eraser = button(page, 'Eraser');
    for (const [width, height] of [[390, 844], [320, 568], [480, 800], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await button(page, 'Pencil').click();
        const before = (await fill.boundingBox())!;
        const erase = (await eraser.boundingBox())!;
        expect(Math.min(before.width, before.height, erase.width, erase.height)).toBeGreaterThanOrEqual(44);
        await page.getByLabel('Drawing canvas').click();
        await expect(button(page, 'Wake up')).toBeVisible();
        const x = before.x + before.width / 2;
        const y = before.y + before.height / 2;
        if (hasTouch) {
            await page.touchscreen.tap(x, y);
        }
        else {
            await page.mouse.click(x, y);
        }
        await expect(fill).toHaveAttribute('aria-pressed', 'true', { timeout: 1200 });
        expect(await fill.boundingBox()).toEqual(before);
        expect(await eraser.boundingBox()).toEqual(erase);
        await button(page, 'Undo').click();
        await expect(button(page, 'Wake up')).toBeHidden();
        expect(await fill.boundingBox()).toEqual(before);
        expect(await eraser.boundingBox()).toEqual(erase);
    }
});

test('first marks leave space for drawing with a single 3D route', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const paper = page.getByLabel('Drawing canvas');
    await paper.click();
    await expect(button(page, 'Try the trout')).toBeHidden();
    for (const name of ['Create 3D', 'Place drawing', 'Animate', 'Rectangle', 'Layers', 'Clear']) {
        await expect(button(page, name)).toBeHidden({ timeout: 1000 });
    }
    for (const [width, height] of [[320, 568], [390, 780], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'quiet-' + width);
        const box = (await paper.boundingBox())!;
        expect(box.width * box.height / (width * height)).toBeGreaterThan(height === 320 ? .55 : .70);
        for (const name of ['Pencil', 'Brush', 'Eraser', 'More tools', 'Undo', 'Colour #f56726', 'Make 3D']) {
            const control = button(page, name);
            await expect(control).toBeInViewport({ ratio: .98 });
            const bounds = (await control.boundingBox())!;
            expect(Math.min(bounds.width, bounds.height), name).toBeGreaterThanOrEqual(44);
        }
        const make = (await button(page, 'Make 3D').boundingBox())!;
        const wake = (await button(page, 'Wake up').boundingBox())!;
        expect(make.x - wake.x - wake.width).toBeGreaterThanOrEqual(4);
        expect(width - make.x - make.width).toBeGreaterThanOrEqual(4);
        await button(page, 'More tools').press('Enter');
        await expect(button(page, 'Layers')).toBeVisible();
        await button(page, 'Rectangle').click();
        await button(page, 'Hide drawing tools').click();
        await expect(button(page, 'Rectangle')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Pencil').click();
    }
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
});
