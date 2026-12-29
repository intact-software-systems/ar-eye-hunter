import { expect, test } from '@playwright/test';

import { drawRecipe } from './drawings/draw-recipe.ts';
import { button, worldFile } from './studio-controls.ts';

test('try two bodies on the same drawing, cancel and undo without changing its paint', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, step).click();
    }
    const original = (await worldFile(page)).world;
    await page.keyboard.press('Escape');
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Shape family').click({ timeout: 2500 });
    const dialog = page.getByRole('dialog', { name: 'Shape family' });
    const choice = dialog.getByLabel('Body style');
    await choice.selectOption('Vessel');
    await expect(button(page, 'Use body')).toBeDisabled();
    await choice.selectOption('Fish');
    await dialog.getByText('Cancel').click();
    await button(page, 'Shape family').click();
    await choice.selectOption('Vehicle');
    await expect(dialog.getByLabel('Family preview')).toBeInViewport({ ratio: .99 });
    await button(page, 'Use body').click();
    await expect(dialog).toBeHidden();
    await button(page, 'Undo').click();
    await button(page, 'Shape family').click();
    await choice.selectOption('Vehicle');
    for (const step of ['Use body', 'Place in world', 'Place']) {
        await button(page, step).click();
    }
    const changed = (await worldFile(page)).world.objects[0];
    expect(changed.sketch.grid).toEqual(original.sketch.grid);
    expect(changed.sketch).not.toEqual(original.sketch);
    expect(changed.surface).toBeUndefined();
});
test('spin a painted line into an open vase and place it', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Draw mine', 'More tools', 'Line']) {
        await button(page, name).click();
    }
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + 8.5 * step;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y - 12 * step);
    await page.mouse.down();
    await page.mouse.move(x, y + 12 * step);
    await page.mouse.up();
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape family']) {
        await button(page, name).click();
    }
    await page.getByLabel('Body style').selectOption('Spin a profile', { timeout: 3000 });
    await page.getByLabel('Wall').fill('2');
    await expect(page.getByLabel('Open rim')).toBeChecked();
    for (const name of ['Turn view', 'Use body', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const sketch = world.objects[0].sketch;
    expect(sketch.grid.filter(Boolean)).toEqual(Array(25).fill(3));
    expect(sketch.grid[32 * 64 + 40]).toBe(3);
    expect(sketch.overrides[4096 * 8 + 32 * 64 + 24]).toBeTruthy();
    expect(sketch.overrides[4096 * 8 + 32 * 64 + 32] ?? 0).toBe(0);
});

test('open the heart mug above the rounded base without filling its handle', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'mug');
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Shape family').click();
    await page.getByLabel('Body style').selectOption('Vessel');
    const box = (await page.getByLabel('Mark blocks').boundingBox())!;
    const step = Math.min(box.width, box.height) / 66;
    await page.mouse.click(box.x + box.width / 2 - 4.5 * step, box.y + box.height / 2 - 12.5 * step);
    await expect(button(page, 'Use body')).toBeEnabled({ timeout: 2000 });
    await button(page, 'Use body').click();
    await button(page, 'Hide tools').click();
    for (const angle of ['Top', 'Front top right']) {
        await button(page, 'Camera').click();
        await page.getByLabel('Choose angle', { exact: true }).selectOption(angle);
        await button(page, 'Done').click();
        await page.evaluate(() =>
            new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        );
        await test.info().attach(angle, {
            body: await page.screenshot({ type: 'jpeg', quality: 90 }),
            contentType: 'image/jpeg'
        });
    }
    for (const name of ['Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const { overrides, grid, depth } = world.objects[0].sketch;
    expect(depth).toBeGreaterThan(8);
    function ink(x: number, y: number) {
        const pixel = y * 64 + x;
        return overrides[8 * 4096 + pixel] ?? grid[pixel];
    }
    expect(ink(27, 19)).toBe(0);
    expect(ink(27, 40)).toBe(0);
    expect(ink(27, 50)).toBeTruthy();
    expect(ink(48, 33)).toBe(0);
    expect(ink(55, 31)).toBeTruthy();
});
