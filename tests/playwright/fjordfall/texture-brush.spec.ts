import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';

import { waitForProjectionBitmap } from './rendering-checks.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function startTrout(page: Page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
}

async function troutGrid(canvas: Locator) {
    await waitForProjectionBitmap(canvas);
    const box = (await canvas.boundingBox())!;
    const step = Math.min(box.width / 46, box.height / 18);
    return { step, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('brush across the trout stripes on Low and reopen the painted faces offline', async ({ page, context }) => {
    await startTrout(page);
    const source = (await worldFile(page)).world.sketch;
    for (const name of ['Close', 'Shape', 'Edit details', 'Edit six views', 'Expand Back']) {
        await button(page, name).click();
    }
    const texture = button(page, 'Texture');
    await expect(texture).toBeInViewport({ ratio: 1, timeout: 2500 });
    await texture.click();
    const brush = page.getByLabel('Brush texture');
    const canvas = page.getByLabel('Back blocks');
    const styles = ['Fur', 'Feathers', 'Scales', 'Polished', 'Metal'];
    for (const [i, style] of styles.entries()) {
        await brush.selectOption({ label: style });
        const { x, y: centre, step } = await troutGrid(canvas);
        const y = centre + (i - 1.5) * step;
        const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
        const before = await pixels();
        await page.mouse.move(x - step * 15, y);
        await page.mouse.down();
        await page.mouse.move(x + step * 13, y, { steps: 4 });
        await page.mouse.up();
        await page.mouse.move(0, 0);
        expect(before === await pixels()).toBe(false);
        await button(page, 'Undo edit').click();
        expect(before === await pixels()).toBe(true);
        await button(page, 'Redo edit').click();
    }
    await picture(page, 'five-strokes');
    await button(page, 'Done').click();
    await picture(page, 'trout-on-low');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { sketch } = (await worldFile(page)).world.objects[0];
    expect(sketch.grid).toEqual(source.grid);
    expect(sketch.faceInks).toBeUndefined();
    const finishes = Object.entries(sketch.faceFinishes ?? {});
    for (const style of styles) {
        const line = finishes.filter(([, finish]) => finish.properties.style === style);
        expect(line.length).toBeGreaterThanOrEqual(28);
        expect(new Set(line.map(([key]) => source.grid[Math.floor(Number(key) / 6) % source.grid.length])).size)
            .toBeGreaterThan(1);
        for (const [, finish] of line) {
            expect(finish.properties).toMatchObject({ grain: 'Right' });
        }
    }
});

test('broad scales and feathers remain visible across stripes at phone size on Low', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startTrout(page);
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    const pixels = async () => {
        const frame = await page.screenshot({ scale: 'css', clip: { x: 0, y: 105, width: 390, height: 200 } });
        return sharp(frame).removeAlpha().raw().toBuffer();
    };
    const before = await pixels();
    for (const name of ['Edit six views', 'Expand Back', 'Texture']) {
        await button(page, name).click();
    }
    const { x, y, step } = await troutGrid(page.getByLabel('Back blocks'));
    for (const [style, left] of [['Scales', -14], ['Feathers', 0]] as const) {
        await page.getByLabel('Brush texture').selectOption({ label: style });
        await page.mouse.move(x + (left + .5) * step, y - 4.5 * step);
        await page.mouse.down();
        for (let row = 0; row < 10; row++) {
            const start = left + (row % 2 ? 13 : 0);
            const end = left + (row % 2 ? 0 : 13);
            await page.mouse.move(x + (start + .5) * step, y + (row - 4.5) * step);
            await page.mouse.move(x + (end + .5) * step, y + (row - 4.5) * step);
        }
        await page.mouse.up();
    }
    await button(page, 'Done').click();
    await picture(page, 'broad-patterns');
    checkTroutPatterns(before, await pixels());
});

// Sample orange pigment inside each patch, away from the outline and centre seam.
function checkTroutPatterns(before: Buffer, after: Buffer) {
    for (const [name, start] of [['Scales', 135], ['Feathers', 202]] as const) {
        let pigment = 0, distinct = 0, warm = 0;
        for (let i = 0; i < before.length; i += 3) {
            const column = i / 3 % 390;
            if (
                column < start || column >= start + 48 || before[i] - before[i + 1] < 30 ||
                before[i + 1] - before[i + 2] < 25
            ) {
                continue;
            }
            pigment++;
            warm += Number(after[i] > after[i + 2] + 30);
            if ([0, 1, 2].some((c) => Math.abs(before[i + c] - after[i + c]) > 15)) {
                distinct++;
            }
        }
        expect.soft(distinct / pigment, name).toBeGreaterThan(.25);
        expect.soft(warm / pigment, name).toBeGreaterThan(.8);
    }
}
