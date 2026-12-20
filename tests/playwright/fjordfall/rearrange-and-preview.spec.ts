import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
});

async function mark(page: Page, x: number, y: number) {
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    await canvas.click({ position: { x: box.width / 2 + (x - 31.5) * cell, y: box.height / 2 + (y - 31.5) * cell } });
}

test('rotate and resize a triangular copy without duplicating a mark outside the lasso', async ({ page, browserName, hasTouch }) => {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #cc4144').click();
    await mark(page, 22, 22);
    await button(page, 'Colour #5d83da').click();
    await mark(page, 24, 22);
    await button(page, 'Colour #ffad3c').click();
    await mark(page, 28, 28);
    await mark(page, 38, 22);
    await button(page, 'Drawing options').click();
    await button(page, 'Select area').click();
    await picture(page, 'selection');
    await expect(button(page, 'Apply selection')).toHaveAccessibleDescription(/move, copy or erase/i, {
        timeout: 1300
    });
    await button(page, 'Lasso').press('Enter');
    const preview = page.getByLabel('Selection preview');
    const bounds = (await preview.boundingBox())!;
    const touch = browserName === 'chromium' && hasTouch ? await page.context().newCDPSession(page) : undefined;
    for (const [i, [x, y]] of [[20, 20], [31, 20], [20, 31], [20, 20]].entries()) {
        const point = { x: bounds.x + bounds.width * (x + .5) / 64, y: bounds.y + bounds.height * (y + .5) / 64 };
        if (touch) {
            await touch.send('Input.dispatchTouchEvent', {
                type: i === 0 ? 'touchStart' : 'touchMove',
                touchPoints: [point]
            });
        }
        else {
            await page.mouse.move(point.x, point.y);
            if (i === 0) {
                await page.mouse.down();
            }
        }
    }
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.mouse.up();
    }
    await button(page, 'Copy').click();
    await button(page, 'Rotate 90°').press('Enter');
    const width = page.getByLabel('Width in pixels');
    await expect(width).toHaveValue('12');
    await expect(page.getByLabel('Height in pixels')).toHaveValue('12');
    await width.fill('64');
    await expect(button(page, 'Apply selection')).toBeDisabled();
    await width.fill('24');
    await expect(page.getByRole('status').filter({ hasText: /Paint to replace/ })).toContainText('1');
    await picture(page, 'lasso');
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(preview).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Replace paint')).toBeInViewport({ ratio: 1 });
    await picture(page, 'landscape');
    await button(page, 'Replace paint').click();
    const original = Array<number>(4096).fill(0);
    original[22 * 64 + 22] = 4;
    original[22 * 64 + 24] = 6;
    original[28 * 64 + 28] = 2;
    original[22 * 64 + 38] = 2;
    const result = original.slice();
    result.fill(4, 22 * 64 + 38, 22 * 64 + 40);
    result.fill(6, 24 * 64 + 38, 24 * 64 + 40);
    expect((await worldFile(page)).world.sketch.grid).toEqual(result);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch.grid).toEqual(original);
});

test('trace a car without writing the guide or adding undo steps', async ({ page, hasTouch }) => {
    await button(page, 'More starters').click();
    await button(page, 'Car').click();
    await picture(page, 'starter');
    const trace = button(page, 'Trace this');
    await expect(trace).toBeInViewport({ ratio: 1 });
    if (hasTouch) {
        await trace.tap();
    }
    else {
        await trace.press('Enter');
    }
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Colour #cc4144').click();
    await mark(page, 53, 7);
    await picture(page, 'tracing');
    const canvas = page.getByLabel('Drawing canvas');
    function carBodyVisible() {
        return canvas.evaluate((board: HTMLCanvasElement) => {
            const [r, g, b] =
                board.getContext('2d')!.getImageData(board.width / 2 + 1, board.height / 2 + 1, 1, 1).data;
            return g > r && g > b;
        });
    }
    await expect.poll(carBodyVisible).toBe(true);
    const hide = button(page, 'Hide guide');
    expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await hide.click();
    await expect.poll(carBodyVisible).toBe(false);
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click();
    const sketch = (await worldFile(page)).world.sketch;
    expect(sketch.grid.filter(Boolean)).toHaveLength(1);
    expect(sketch.grid[7 * 64 + 53]).toBe(4);
    expect(sketch.layers).toBeUndefined();
});

test('move the preview clear of the canvas and keep the first stroke after docking', async ({ page, hasTouch }) => {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Live 3D preview').check();
    await button(page, 'Done').click();
    await mark(page, 10, 20);
    await picture(page, 'preview');
    const move = button(page, 'Move preview');
    const model = page.getByLabel('Rotate drawing in 3D');
    const canvas = page.getByLabel('Drawing canvas');
    const bottom = (await model.boundingBox())!;
    const board = (await canvas.boundingBox())!;
    expect(bottom.y).toBeGreaterThanOrEqual(board.y + board.height);
    if (hasTouch) {
        await move.tap();
    }
    else {
        await move.press('Enter');
    }
    const top = (await model.boundingBox())!;
    expect(top.y + top.height).toBeLessThanOrEqual((await canvas.boundingBox())!.y);
    await mark(page, 20, 25);
    await picture(page, 'top');
    await move.press('ArrowRight');
    const right = (await canvas.boundingBox())!;
    expect(right.x + right.width).toBeLessThanOrEqual((await model.boundingBox())!.x);
    await mark(page, 30, 30);
    const handle = (await move.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x - 50, handle.y + handle.height / 2, { steps: 4 });
    await page.mouse.up();
    const left = (await model.boundingBox())!;
    expect(left.x + left.width).toBeLessThanOrEqual((await canvas.boundingBox())!.x);
    await mark(page, 40, 35);
    await picture(page, 'left');
    const before = await model.screenshot();
    await model.press('ArrowLeft');
    await expect.poll(async () => before.equals(await model.screenshot())).toBe(false);
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid.flatMap((ink, pixel) => ink ? [pixel] : [])).toEqual([
        20 * 64 + 10,
        25 * 64 + 20,
        30 * 64 + 30,
        35 * 64 + 40
    ]);
});

test('moving a zoomed preview leaves the same drawing cell under the centre', async ({ page }) => {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Live 3D preview').check();
    await button(page, 'Done').click();
    const move = button(page, 'Move preview');
    await move.press('ArrowRight');
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const size = Math.min(box.width, box.height);
    await canvas.dispatchEvent('wheel', {
        clientX: box.x + box.width / 2 - size * .455,
        clientY: box.y + box.height / 2 - size * .063,
        deltaY: -1200
    });
    await button(page, 'Colour #cc4144').click();
    await canvas.click();
    await picture(page, 'zoom-right');
    await move.press('ArrowUp');
    await button(page, 'Colour #5d83da').click();
    await canvas.click();
    await picture(page, 'zoom-top');
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid.filter(Boolean)).toEqual([6]);
    expect(grid[28 * 64 + 6]).toBe(6);
});

test('fit pattern preview to a small patch of ink on a phone', async ({ page }) => {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await mark(page, 22, 22);
    await mark(page, 27, 24);
    await button(page, 'Drawing options').click();
    await button(page, 'Pixel patterns').click();
    const preview = page.getByLabel('Pattern preview');
    await expect(preview).toBeVisible();
    const first = (await preview.locator('rect').first().boundingBox())!;
    expect(first.width).toBeGreaterThan(10);
    await picture(page, 'magnified-pattern');
    await expect(page.locator('.pattern-preview [role=status]')).toBeInViewport({ ratio: 1, timeout: 1500 });
    await page.getByLabel('Pattern scope').selectOption('One');
    for (let step = 0; step < 6; step++) {
        await preview.press('ArrowLeft');
    }
    const cursor = preview.locator('rect[stroke]');
    expect(Number(await cursor.getAttribute('x'))).toBeGreaterThanOrEqual(
        Number(await preview.locator('rect').first().getAttribute('x'))
    );
});
