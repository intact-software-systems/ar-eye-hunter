import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import {
    button,
    drawSquare,
    worldFile
} from './studio-controls.ts';

interface DrawingControls {
    readonly dialog: Locator;
    readonly canvas: Locator;
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly apply: Locator;
}

async function openDrawing(page: Page): Promise<DrawingControls> {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Draw in 3D').click();
    const dialog = page.getByRole('dialog', { name: 'Draw in 3D' });
    const canvas = dialog.getByLabel('3D drawing canvas');
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const size = Math.min(box.width, box.height);
    const apply = dialog.getByRole('button', { name: 'Apply' });
    return { dialog, canvas, x, y, size, apply };
}

async function placeAndExport(page: Page) {
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    return (await worldFile(page)).world.objects[0].sketch;
}

test('a pencil line across the tilted front stays visible all the way to its tip', async ({ page }) => {
    const { dialog, x, y, size, apply } = await openDrawing(page);
    await dialog.getByRole('button', { name: /Stroke colour/ }).click();
    await button(page, 'Red').click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - size * .18, y, { steps: 8 });
    await page.mouse.up();
    await apply.click();
    const sketch = await placeAndExport(page);
    const red = Object.entries(sketch.overrides).filter(([, ink]) => sketch.palette[ink - 1]?.colour === '#cc4144');
    const columns = new Set(red.map(([key]) => Number(key) % 64));
    expect(columns.size).toBeGreaterThanOrEqual(5);
});

test('see a dot in open space before release and return to the original with Cancel', async ({ page }) => {
    const { dialog, canvas, x, y, size, apply } = await openDrawing(page);
    await canvas.focus();
    await page.mouse.move(x + size * .38, y);
    const before = await canvas.screenshot();
    await page.mouse.down();
    await expect(apply).toBeDisabled();
    await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(false);
    await page.mouse.up();
    await expect(apply).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await button(page, 'Draw in 3D').click();
    await expect(apply).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await placeAndExport(page)).overrides).toEqual({});
});

test('tab away to abandon a keyboard stroke, press Enter to keep one, and recover after reaching an edge', async ({ page }) => {
    const { canvas, dialog, apply, x, y, size } = await openDrawing(page);
    await canvas.press('ArrowRight');
    await expect(button(page, 'Turn')).toBeDisabled();
    await canvas.press('Tab');
    await expect(button(page, 'Turn')).toBeEnabled();
    await expect(apply).toBeDisabled();
    for (let i = 0; i < 6; i++) {
        await canvas.press('-');
    }
    await page.mouse.click(x - size * .46, y);
    await expect(dialog.getByRole('status')).toContainText(/edge/i);
    await expect(apply).toBeDisabled();
    await dialog.getByRole('button', { name: 'Fit' }).click();
    await canvas.press('ArrowRight');
    await canvas.press('Enter');
    await expect(apply).toBeEnabled();
    await expect(dialog.getByRole('status')).not.toContainText(/edge/i);
});

test('interrupted strokes and two-finger zoom leave no stray ink @chromium-touch', async ({ page, hasTouch, browserName }) => {
    test.skip(browserName !== 'chromium' || !hasTouch, 'Uses Chromium touch emulation');
    const { canvas, x, y, size, apply } = await openDrawing(page);
    const touch = await page.context().newCDPSession(page);
    const first = { x, y, id: 1 };
    const second = { x: x + size * .1, y, id: 2 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(apply).toBeDisabled();
    const before = await canvas.screenshot();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] });
    await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [first, { ...second, x: x + size * .25 }]
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    await expect(apply).toBeDisabled();
    await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(false);
    await canvas.tap();
    await expect(apply).toBeEnabled();
});
