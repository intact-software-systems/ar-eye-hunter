import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';
import { textContrast } from './text-contrast.ts';

async function openDrawing(page: Page) {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    const open = button(page, 'Draw in 3D');
    await expect(open).toBeInViewport({ ratio: .99, timeout: 2500 });
    await open.click();
    return page.getByRole('complementary', { name: 'Draw in 3D' });
}

test('draw out from a model, turn and add a thicker stroke, then keep both offline', async ({ page, context }) => {
    const tools = await openDrawing(page);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await expect(button(page, 'Pencil')).toHaveAttribute('aria-pressed', 'true');
    const undo = button(page, 'Undo');
    await expect(undo).toBeDisabled();
    await picture(page, 'pencil');
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const distance = Math.min(box.width, box.height) * .34;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - distance, { steps: 6 });
    await expect(button(page, 'Undo')).toBeDisabled();
    await picture(page, 'drawing');
    await page.mouse.up();
    await expect(undo).toBeEnabled();
    await button(page, 'Turn').click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + distance, y + 15, { steps: 4 });
    await page.mouse.up();
    await button(page, 'Brush').click();
    await canvas.click();
    await undo.click();
    await expect(undo).toBeEnabled();
    await button(page, 'Redo').click();
    await picture(page, 'brush');
    await button(page, 'Done').click();
    await expect(tools).toBeHidden();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const sketch = world.objects[0].sketch;
    expect(sketch.depth).toBeGreaterThan(6);
    expect(Object.values(sketch.overrides).filter(Boolean).length).toBeGreaterThan(6);
});

test('pick a stroke colour or dismiss the palette without drawing on the model', async ({ page, hasTouch }) => {
    const tools = await openDrawing(page);
    const colour = tools.getByRole('button', { name: /Stroke colour/ });
    const palette = page.getByRole('group', { name: 'Choose stroke colour' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    for (const [width, height] of [[320, 568], [480, 320]]) {
        await page.setViewportSize({ width, height });
        const box = (await canvas.boundingBox())!;
        const x = box.x + 12;
        const y = box.y + box.height / 2;
        await expect(colour).toBeInViewport({ ratio: .99, timeout: 3000 });
        await colour.click();
        const swatches = palette.getByRole('button', { name: /^(?!Close colours$).+/ });
        await expect(swatches).toHaveCount(16);
        await picture(page, 'palette-' + width);
        for (const swatch of await swatches.all()) {
            await expect(swatch).toBeInViewport({ ratio: .99 });
            const target = (await swatch.boundingBox())!;
            expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
        }
        if (hasTouch) {
            await page.touchscreen.tap(x, y);
        }
        else {
            await page.mouse.click(x, y);
        }
        await expect(palette).toBeHidden();
        await expect(button(page, 'Undo')).toBeDisabled();
    }
    await colour.press('Enter');
    await page.keyboard.press('Escape');
    await expect(colour).toBeFocused();
    await colour.press('Enter');
    const gold = palette.getByRole('button', { name: 'Gold', exact: true });
    await gold.focus();
    await expect(palette.getByText('Gold', { exact: true })).toBeVisible();
    if (hasTouch) {
        await gold.tap();
    }
    else {
        await gold.press('Enter');
    }
    await expect(colour).toHaveAccessibleName(/Gold/);
    await expect(button(page, 'Undo')).toBeDisabled();
});

test('keep the next action visible while changing colour and undoing strokes', async ({ page }) => {
    const tools = await openDrawing(page);
    const status = tools.getByRole('status');
    await expect(status).toContainText('thin');
    const pencil = button(page, 'Pencil');
    await pencil.hover();
    expect(await pencil.evaluate(textContrast)).toBeGreaterThanOrEqual(4.5);
    await button(page, 'Turn').click();
    await expect(status).toContainText('zoom');
    await pencil.click();
    for (const [width, height] of [[320, 568], [480, 320], [568, 320], [844, 390], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Magic', 'Done', 'Fit', 'Pencil', 'Brush', 'Turn']) {
            const control = tools.getByRole('button', { name, exact: true });
            await expect(control).toBeInViewport({ ratio: .99 });
            const box = (await control.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        await picture(page, 'tools-' + width);
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await tools.getByRole('button', { name: /Stroke colour/ }).click();
    await button(page, 'Gold').click();
    await canvas.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Brush').click();
    await expect(status).toContainText('thick');
    await canvas.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const ink = Object.values(world.objects[0].sketch.overrides).filter(Boolean);
    expect(ink.length).toBeGreaterThan(0);
    expect(new Set(ink)).toEqual(new Set([2]));
});

test('turn the model over and draw on the back without losing the front stroke', async ({ page }) => {
    const tools = await openDrawing(page);
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const colour = tools.getByRole('button', { name: /Stroke colour/ });
    await colour.click();
    await button(page, 'Red').click();
    await canvas.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Turn').click();
    const box = (await canvas.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * .06, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .94, y, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Pencil').click();
    await colour.click();
    await button(page, 'Gold').click();
    await canvas.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Redo').click();
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const { depth, overrides } = world.objects[0].sketch;
    expect(depth).toBeGreaterThanOrEqual(8);
    const additions = Object.entries(overrides);
    expect(additions.some(([key, ink]) => ink === 2 && Number(key) < 4096)).toBe(true);
    expect(additions.some(([key, ink]) => ink === 4 && Number(key) >= (depth - 1) * 4096)).toBe(true);
});

test('fit a wide starter across a landscape phone with room to draw', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape', 'Draw in 3D']) {
        await button(page, name).click();
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    async function fishWidth() {
        const frame = await canvas.screenshot({ scale: 'css' });
        return page.evaluate(async (image) => {
            const fish = new Image();
            fish.src = 'data:image/png;base64,' + image;
            await fish.decode();
            const buffer = document.createElement('canvas');
            buffer.width = fish.width;
            buffer.height = fish.height;
            const context = buffer.getContext('2d')!;
            context.drawImage(fish, 0, 0);
            const { data } = context.getImageData(0, 0, fish.width, fish.height);
            let left = fish.width;
            let right = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] > 150 && data[i + 2] < 100) {
                    const x = (i / 4) % fish.width;
                    left = Math.min(left, x);
                    right = Math.max(right, x);
                }
            }
            return right - left;
        }, frame.toString('base64'));
    }
    await picture(page, 'landscape-fish');
    const initial = await fishWidth();
    expect(initial).toBeGreaterThan(230);
    await canvas.press('-');
    expect(await fishWidth()).toBeLessThan(initial);
    await button(page, 'Fit').click();
    expect(await fishWidth()).toEqual(initial);
});

test('draw on the existing workshop canvas, undo each gesture and reload the autosaved draft', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    const canvas = page.getByLabel('Creation workshop');
    const original = await canvas.elementHandle();
    await button(page, 'Pencil').click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 1000 });
    await expect(page.locator('canvas:visible')).toHaveCount(1);
    expect(await canvas.evaluate((node, previous) => node === previous, original)).toBe(true);
    await canvas.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await canvas.click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects[0].sketch.depth).toBe(7);
});
