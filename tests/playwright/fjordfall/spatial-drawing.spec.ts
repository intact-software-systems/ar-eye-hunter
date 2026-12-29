import { expect, test, type Page } from '@playwright/test';

import { button, drawSquare, picture, worldFile } from './studio-controls.ts';

async function openDrawing(page: Page) {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    const open = button(page, 'Draw in 3D');
    await expect(open).toBeInViewport({ ratio: .99, timeout: 2500 });
    await open.click();
    return page.getByRole('dialog', { name: 'Draw in 3D' });
}

test('draw out from a model, turn and add a thicker stroke, then keep both offline', async ({ page, context }) => {
    const dialog = await openDrawing(page);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    const canvas = dialog.getByLabel('3D drawing canvas');
    await expect(button(page, 'Pencil')).toHaveAttribute('aria-pressed', 'true');
    const undo = dialog.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeDisabled();
    await picture(page, 'pencil');
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const distance = Math.min(box.width, box.height) * .34;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - distance, { steps: 6 });
    await expect(button(page, 'Apply')).toBeDisabled();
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
    await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
    await picture(page, 'brush');
    await button(page, 'Apply').click();
    await expect(dialog).toBeHidden();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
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

test('keep the next action visible while changing colour and undoing strokes', async ({ page }) => {
    const dialog = await openDrawing(page);
    const status = dialog.getByRole('status');
    await expect(status).toContainText('thin');
    for (const [width, height] of [[320, 568], [480, 320], [568, 320], [844, 390], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Cancel', 'Undo', 'Redo', 'Apply', 'Fit', 'Pencil', 'Brush', 'Turn']) {
            const control = dialog.getByRole('button', { name, exact: true });
            await expect(control).toBeInViewport({ ratio: .99 });
            const box = (await control.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        await picture(page, 'tools-' + width);
    }
    const canvas = dialog.getByLabel('3D drawing canvas');
    await dialog.getByLabel('Stroke colour').selectOption({ label: 'Gold' });
    await canvas.click();
    await expect(status).toContainText('1 stroke');
    await expect(status).toContainText('Apply');
    await button(page, 'Brush').click();
    await expect(status).toContainText('thick');
    await canvas.click();
    await expect(status).toContainText('2 strokes');
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(status).toContainText('1 stroke');
    await button(page, 'Apply').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const ink = Object.values(world.objects[0].sketch.overrides).filter(Boolean);
    expect(ink.length).toBeGreaterThan(0);
    expect(new Set(ink)).toEqual(new Set([2]));
});

test('turn the model over and draw on the back without losing the front stroke', async ({ page }) => {
    const dialog = await openDrawing(page);
    const canvas = dialog.getByLabel('3D drawing canvas');
    const colour = dialog.getByLabel('Stroke colour');
    await colour.selectOption({ label: 'Red' });
    await canvas.click();
    await expect(dialog.getByRole('status')).toContainText('1 stroke');
    await button(page, 'Turn').click();
    const box = (await canvas.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * .06, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .94, y, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Pencil').click();
    await colour.selectOption({ label: 'Gold' });
    await canvas.click();
    await expect(dialog.getByRole('status')).toContainText('2 strokes');
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('1 stroke');
    await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
    await button(page, 'Apply').click();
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
