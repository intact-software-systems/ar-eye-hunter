import { expect, test } from '@playwright/test';

import { button, picture, waitForProjectionBitmap, worldFile } from './studio-controls.ts';

test('brush across the trout stripes on Low and reopen the painted faces offline', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    const source = (await worldFile(page)).world.sketch;
    for (const name of ['Close', 'Shape', 'Edit six views', 'Expand Back']) {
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
        await waitForProjectionBitmap(canvas);
        const box = (await canvas.boundingBox())!;
        const step = Math.min(box.width / 46, box.height / 18);
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2 + (i - 1.5) * step;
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
