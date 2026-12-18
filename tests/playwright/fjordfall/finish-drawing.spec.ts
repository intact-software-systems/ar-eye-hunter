import { expect, test } from '@playwright/test';
import { button, drawSquare, worldFile } from './studio-controls.ts';

test('compare five finishes under the same light then place the toy with its own colours', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const step of ['Make 3D', 'Paint', 'Try finishes']) {
        await button(page, step).click({ timeout: 3800 });
    }
    await expect(button(page, 'Keep finish')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Mechanical')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Plain')).toBeInViewport({ ratio: 1 });
    for (const finish of ['Soft', 'Magical', 'Mechanical', 'Wooden', 'Wild']) {
        await button(page, finish).click();
        await expect(button(page, finish)).toHaveAttribute('aria-pressed', 'true');
    }
    await button(page, 'Turn around').click();
    await button(page, 'Keep finish').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.values(item.paintProperties ?? {}).map((p) => p?.style)).toContain('Feathers');
    expect(item.sketch.grid.filter(Boolean)).toHaveLength(400);
});

test('wrap a scarf around a model from a single touch', async ({ page }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Shape by touch']) {
        await button(page, step).click();
    }
    await page.getByLabel('Shape gesture').selectOption('Scarf', { timeout: 3000 });
    await page.getByLabel('Touch model').tap();
    await page.getByLabel('Touch model').press('ArrowDown');
    await expect(page.locator('.touch-view output')).toHaveText('1');
    await button(page, 'Keep edit').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    const sides = new Set(Object.keys(item.sketch.faceInks ?? {}).map((k) => Number(k) % 6));
    expect(sides).toEqual(new Set([0, 1, 4, 5]));
    expect(item.faceDesign).toBeUndefined();
});
