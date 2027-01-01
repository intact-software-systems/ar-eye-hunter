import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('the first stroke keeps Fill under the same fingertip without adding another play action', async ({ page, hasTouch }) => {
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
        await expect(button(page, 'Move & play')).toBeHidden({ timeout: 1200 });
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
        await expect(button(page, 'Pose')).toBeHidden();
        expect(await fill.boundingBox()).toEqual(before);
        expect(await eraser.boundingBox()).toEqual(erase);
    }
});

test('first marks leave space for drawing with a single 3D route', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const paper = page.getByLabel('Drawing canvas');
    await paper.click();
    await expect(button(page, 'Draw mine')).toBeHidden();
    for (const name of ['Create 3D', 'Place drawing', 'Animate', 'Rectangle', 'Layers', 'Clear']) {
        await expect(button(page, name)).toBeHidden({ timeout: 1000 });
    }
    for (const [width, height] of [[320, 568], [390, 780], [568, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'quiet-' + width);
        const box = (await paper.boundingBox())!;
        if (width === 320) {
            expect(Math.min(box.width, box.height)).toBe(width);
        }
        else {
            expect(box.width * box.height / (width * height)).toBeGreaterThan(height === 320 ? .55 : .70);
        }
        for (const name of ['Pencil', 'Brush', 'Eraser', 'More tools', 'Undo', 'Colour #f56726', 'Make 3D']) {
            const control = button(page, name);
            await expect(control).toBeInViewport({ ratio: .98 });
            const bounds = (await control.boundingBox())!;
            expect(Math.min(bounds.width, bounds.height), name).toBeGreaterThanOrEqual(44);
        }
        const make = (await button(page, 'Make 3D').boundingBox())!;
        await expect(button(page, 'Pose')).toBeHidden();

        expect(width - make.x - make.width).toBeGreaterThanOrEqual(4);
        await button(page, 'More tools').press('Enter');
        await expect(button(page, 'Layers')).toBeVisible();
        await expect(button(page, 'Pose')).toBeInViewport({ ratio: .99 });
        await button(page, 'Rectangle').click();
        await button(page, 'Hide drawing tools').click();
        await expect(button(page, 'Rectangle')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Pencil').click();
    }
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
});

test('Brush width leaves the same colour under the fingertip', async ({ page, hasTouch }) => {
    await page.goto('/#studio');
    const orange = button(page, 'Colour #f56726');
    for (
        const [width, height] of [[390, 844], [320, 568], [480, 320], [568, 320], [844, 390], [640, 768], [820, 1180], [
            1366,
            768
        ]]
    ) {
        await page.setViewportSize({ width, height });
        await button(page, 'Fill').click();
        await button(page, 'Colour #ffad3c').click();
        // The outer 5px are the panel's own colour, and Safari's scroll position can hide one of them.
        await expect(orange).toBeInViewport({ ratio: .97, timeout: 1000 });
        await picture(page, width + '-fill');
        const swatch = (await orange.boundingBox())!;
        await button(page, 'Brush').click();
        await expect(page.getByLabel('Brush width')).toBeVisible();
        await picture(page, width + '-brush');
        expect.soft(await orange.boundingBox(), String(width)).toEqual(swatch);
        const x = swatch.x + swatch.width / 2;
        const y = swatch.y + swatch.height / 2;
        if (hasTouch) {
            await page.touchscreen.tap(x, y);
        }
        else {
            await page.mouse.click(x, y);
        }
        await expect.soft(orange).toHaveAttribute('aria-pressed', 'true');
    }
});

test('Build and Guide remain reachable while drawing and opening tools', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const paper = page.getByLabel('Drawing canvas');
    await paper.click();
    for (
        const [width, height] of [[320, 568], [390, 844], [480, 320], [568, 320], [844, 390], [640, 768], [820, 1180], [
            1366,
            768
        ]]
    ) {
        await page.setViewportSize({ width, height });
        await picture(page, width + '-folded');
        const build = button(page, 'Build');
        const guide = button(page, 'Guide');
        const make = button(page, 'Make 3D');
        const makeBounds = await make.boundingBox();
        const opener = await button(page, 'More tools').boundingBox();
        const buildBounds = (await build.boundingBox())!;
        const guideBounds = (await guide.boundingBox())!;
        expect.soft(guideBounds.y, 'Guide beside Build at ' + width).toBeLessThan(buildBounds.y + buildBounds.height);
        await button(page, 'More tools').click();
        await picture(page, width + '-expanded');
        expect.soft(await make.boundingBox(), String(width)).toEqual(makeBounds);
        expect.soft(await button(page, 'Hide drawing tools').boundingBox(), String(width)).toEqual(opener);
        expect.soft(await build.boundingBox(), String(width)).toEqual(buildBounds);
        expect.soft(await guide.boundingBox(), String(width)).toEqual(guideBounds);
        await expect.soft(button(page, 'Create 3D')).toBeHidden({ timeout: 200 });
        for (const control of [build, guide, button(page, 'Eraser'), button(page, 'Make 3D')]) {
            await expect.soft(control).toBeInViewport({ ratio: 1, timeout: 200 });
            const box = (await control.boundingBox())!;
            expect.soft(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            expect.soft(
                await control.evaluate((element) => {
                    const { x, y, width, height } = element.getBoundingClientRect();
                    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                })
            ).toBe(true);
        }
        await button(page, 'Hide drawing tools').click();
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await button(page, 'Guide').click({ timeout: 1000 });
    await button(page, 'Close guide').click();
    await button(page, 'Build').click();
    await expect(page.getByLabel('Fjordfall landscape', { exact: true })).toBeVisible();
});

for (const [width, height] of [[480, 320], [320, 568]]) {
    test(`expanded tools keep the changed drawing usable alongside Resume 3D at ${width} × ${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Draw', 'Eraser']) {
            await button(page, name).click();
        }
        const canvas = page.getByLabel('Drawing canvas');
        await canvas.click();
        const resume = button(page, 'Resume 3D');
        await expect(resume).toBeInViewport({ ratio: 1 });
        const folded = (await canvas.boundingBox())!;
        await button(page, 'More tools').click();
        await expect(button(page, 'Layers')).toBeVisible();
        await picture(page, 'expanded-revision');
        const expanded = (await canvas.boundingBox())!;
        expect(Math.min(expanded.width, expanded.height)).toBe(Math.min(folded.width, folded.height));
        await expect(button(page, 'Colour #f56726')).toBeInViewport({ ratio: .99 });
        await resume.click();
        await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
        await button(page, 'Draw').click();
        await button(page, 'Make 3D').click();
        await expect(button(page, 'Update creation')).toBeVisible();
    });
}
