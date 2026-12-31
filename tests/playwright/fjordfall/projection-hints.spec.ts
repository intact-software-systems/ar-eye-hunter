import { expect, test } from '@playwright/test';
import { waitForProjectionBitmap } from './rendering-checks.ts';
import { button, picture } from './studio-controls.ts';
test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
});
test('return from Focus to the painted side and enlarge the Reshape drawing', async ({ page }) => {
    await button(page, 'Focus').click();
    await picture(page, 'focus');
    const hint = page.getByText('Tap Painted side to see your drawing again.');
    await expect(hint).toBeVisible({ timeout: 1500 });
    await button(page, 'Painted side').click();
    await picture(page, 'painted-side');
    await expect(hint).toBeHidden();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Stretch').click();
    await picture(page, 'both');
    const plane = page.getByLabel('Silhouette blocks');
    const before = (await plane.boundingBox())!;
    await button(page, 'Drawing').click();
    await picture(page, 'drawing');
    expect((await plane.boundingBox())!.width).toBeGreaterThan(before.width);
});
for (const tool of ['Texture', 'Finish']) {
    test(tool + ' shows a temporary sample on the actual face', async ({ page }) => {
        for (const name of ['Shape', 'Edit details', 'Edit six views', 'Expand Back', tool]) {
            await button(page, name).click();
        }
        const canvas = page.getByLabel('Back blocks');
        await waitForProjectionBitmap(canvas);
        const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
        const before = await pixels();
        const { x, y, width, height } = (await canvas.boundingBox())!;
        await page.mouse.move(x + width / 2, y + height / 2);
        await picture(page, tool + '-hover');
        await expect.poll(async () => before !== await pixels(), { timeout: 1500 }).toBe(true);
        await page.mouse.move(0, 0);
        await expect.poll(async () => before === await pixels()).toBe(true);
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + 56, y + height / 2, { steps: 7 });
        await picture(page, tool + '-stroke');
        await expect(button(page, 'Undo edit')).toBeDisabled();
        const stroke = await pixels();
        expect(stroke !== before).toBe(true);
        await page.mouse.up();
        await picture(page, tool + '-release');
        if (tool === 'Texture') {
            await page.mouse.move(0, 0);
            expect(stroke === await pixels()).toBe(true);
            await button(page, 'Undo edit').click();
        }
        expect(before === await pixels()).toBe(true);
    });
}
