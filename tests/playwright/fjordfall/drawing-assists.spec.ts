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

async function stroke(page: Page, points: number[][], preview?: 'touch' | 'mouse') {
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const touch = preview === 'touch' ? await page.context().newCDPSession(page) : undefined;
    for (const [index, [x, y]] of points.entries()) {
        const point = { x: box.x + box.width / 2 + (x - 31.5) * cell, y: box.y + box.height / 2 + (y - 31.5) * cell };
        if (touch) {
            // Chromium can acknowledge touchMove before delivering the sample to the board.
            const sample = await canvas.evaluateHandle((node, event) => ({
                delivered: new Promise<void>((resolve) => node.addEventListener(event, () => resolve(), { once: true }))
            }), index === 0 ? 'pointerdown' : 'pointermove');
            await touch.send('Input.dispatchTouchEvent', {
                type: index === 0 ? 'touchStart' : 'touchMove',
                touchPoints: [point]
            });
            await sample.evaluate(({ delivered }) => delivered);
            await sample.dispose();
            continue;
        }
        await page.mouse.move(point.x, point.y);
        if (index === 0) {
            await page.mouse.down();
        }
    }
    const bitmap = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
    const shown = preview ? await bitmap() : undefined;
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.mouse.up();
    }
    if (shown) {
        expect(await bitmap()).toEqual(shown);
    }
}

test.beforeEach(async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #cc4144').click();
});

test('steady a shaky brush, taper its tips and keep the pencil exact', async ({ page, browserName, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Brush').click();
    await button(page, 'Drawing options').click();
    await picture(page, 'brush-options');
    await page.getByLabel('Stroke width').selectOption('1');
    await button(page, 'Done').click();
    const shaky = Array.from({ length: 33 }, (_, i) => [10 + i, 10 + i % 2]);
    await stroke(page, shaky);
    const raw = (await worldFile(page)).world.sketch.grid;
    expect(raw.slice(640, 704).filter(Boolean)).toHaveLength(17);
    expect(raw.slice(704, 768).filter(Boolean)).toHaveLength(16);
    await button(page, 'Close').click();
    await button(page, 'Drawing options').click();
    const steady = page.getByLabel('Steady', { exact: true });
    await expect(page.getByRole('group', { name: 'Brush', exact: true }).getByLabel('Pen pressure')).toBeVisible({
        timeout: 1300
    });
    await expect(steady).not.toBeChecked();
    await expect(page.getByLabel('Taper', { exact: true })).not.toBeChecked();
    const dialog = page.getByRole('dialog', { name: 'Drawing options' });
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(button(page, 'Done')).toBeInViewport({ ratio: 1 });
    await steady.press('Space');
    await expect(steady).toBeChecked();
    await button(page, 'Done').press('Enter');
    await stroke(page, shaky.map(([x, y]) => [x, y + 12]));
    await button(page, 'Drawing options').click();
    await page.getByLabel('Stroke width').selectOption('9');
    await page.getByLabel('Taper', { exact: true }).check();
    await button(page, 'Done').click();
    await stroke(page, [[10, 39], [42, 39]], browserName === 'chromium' && hasTouch ? 'touch' : 'mouse');
    await button(page, 'Pencil').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Drawing symmetry').selectOption('Left and right');
    await button(page, 'Done').click();
    await stroke(page, [[12, 55]]);
    await picture(page, 'brush-comparison');
    const grid = (await worldFile(page)).world.sketch.grid;
    const rows = [22, 23].map((y) => grid.slice(y * 64, y * 64 + 64).filter(Boolean).length);
    expect(Math.max(...rows)).toBeGreaterThan(25);
    expect(grid[22 * 64 + 10]).toBe(4);
    expect(grid[22 * 64 + 42]).toBe(4);
    const width = (x: number) => grid.filter((ink, i) => ink && i % 64 === x && i >= 30 * 64 && i < 50 * 64).length;
    expect(width(26)).toBe(9);
    expect(width(10)).toBeLessThan(width(26));
    expect(width(42)).toBeLessThan(width(26));
    expect(grid.slice(50 * 64).filter(Boolean)).toHaveLength(2);
    expect(grid[55 * 64 + 12]).toBe(4);
    expect(grid[55 * 64 + 51]).toBe(4);
});

test('curve a line and join nearby ends without changing a straight line by default', async ({ page, browserName, hasTouch }) => {
    await button(page, 'Line').click();
    await stroke(page, [[10, 20], [26, 6], [42, 20]]);
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid.filter(Boolean)).toHaveLength(33);
    expect(grid[20 * 64 + 26]).toBe(4);
    await button(page, 'Close').click();
    await button(page, 'Drawing options').click();
    await picture(page, 'line-options');
    await expect(page.getByLabel('Curve', { exact: true })).not.toBeChecked();
    await expect(page.getByLabel('Join ends', { exact: true })).not.toBeChecked();
    await page.getByLabel('Curve', { exact: true }).check();
    await page.getByLabel('Join ends', { exact: true }).check();
    await button(page, 'Done').click();
    await stroke(page, [[45, 46]]);
    await stroke(page, [[10, 46], [26, 32], [42, 46]], browserName === 'chromium' && hasTouch ? 'touch' : 'mouse');
    await picture(page, 'joined-curve');
    const curved = (await worldFile(page)).world.sketch.grid;
    expect(curved[32 * 64 + 26]).toBe(4);
    expect(curved[46 * 64 + 26]).toBe(0);
    expect(curved.slice(46 * 64 + 42, 46 * 64 + 46)).toEqual([4, 4, 4, 4]);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    const previous = grid.slice();
    previous[46 * 64 + 45] = 4;
    expect((await worldFile(page)).world.sketch.grid).toEqual(previous);
});

test('fill only the tapped pocket across a gap and undo the whole fill', async ({ page, hasTouch }) => {
    await button(page, 'Rectangle').click();
    await stroke(page, [[10, 10], [30, 30]]);
    await button(page, 'Eraser').click();
    await stroke(page, [[20, 10]]);
    await button(page, 'Colour #5d83da').click();
    await button(page, 'Fill').click();
    await stroke(page, [[20, 20]]);
    const leak = (await worldFile(page)).world.sketch.grid;
    expect(leak.filter((ink) => ink === 6)).toHaveLength(4017);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    await button(page, 'Drawing options').click();
    await picture(page, 'fill-options');
    for (const label of ['Fill gap tolerance', 'Stroke width', 'Drawing symmetry']) {
        const bounds = (await page.getByLabel(label).boundingBox())!;
        expect.soft(Math.min(bounds.width, bounds.height), label).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByLabel('Fill gap tolerance')).toHaveValue('0');
    await page.getByLabel('Fill gap tolerance').selectOption('1');
    await button(page, 'Done').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const position = { x: box.width / 2 - 11.5 * cell, y: box.height / 2 - 11.5 * cell };
    if (hasTouch) {
        await canvas.tap({ position });
    }
    else {
        await canvas.click({ position });
    }
    const filled = (await worldFile(page)).world.sketch.grid;
    expect(filled.filter((ink) => ink === 6)).toHaveLength(361);
    expect(filled[10 * 64 + 20]).toBe(4);
    expect(filled[0]).toBe(0);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    const gap = (await worldFile(page)).world.sketch.grid;
    expect(gap.filter(Boolean)).toHaveLength(79);
    expect(gap[10 * 64 + 20]).toBe(0);
    await button(page, 'Close').click();
    await button(page, 'Eraser').click();
    await stroke(page, [[21, 10]]);
    await button(page, 'Fill').click();
    await stroke(page, [[20, 20]]);
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch.grid).toEqual(gap);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Fill gap tolerance').selectOption('2');
    await button(page, 'Done').click();
    await stroke(page, [[20, 20]]);
    expect((await worldFile(page)).world.sketch.grid).toEqual(filled);
});

test('inspect a small pocket at enlarged scale, drag away to cancel or release inside to fill', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Rectangle').click();
    await stroke(page, [[36, 36], [40, 40]]);
    await button(page, 'Colour #5d83da').click();
    await button(page, 'Fill').click();
    const paper = page.getByLabel('Drawing canvas');
    const box = (await paper.boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + 6.5 * step;
    const y = box.y + box.height / 2 + 6.5 * step;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const enlarged = await paper.evaluate((canvas: HTMLCanvasElement) => {
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height / 2).data;
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i + 2] > 185 && data[i] < 125 && data[i + 1] < 170) {
                blue++;
            }
        }
        return blue;
    });
    expect.soft(enlarged).toBeGreaterThan(500);
    await page.mouse.move(box.x + box.width + 2, y);
    await page.mouse.up();
    const before = (await worldFile(page)).world.sketch.grid;
    expect(before.filter(Boolean)).toHaveLength(16);
    await button(page, 'Close').click();
    await page.mouse.move(x - 4 * step, y);
    await page.mouse.down();
    await page.mouse.move(x, y);
    await page.mouse.up();
    const after = (await worldFile(page)).world.sketch.grid;
    expect(after.filter((ink) => ink === 6)).toHaveLength(9);
    expect(after[0]).toBe(0);
});

test('zoomed fill cancels at the visible paper boundary', async ({ page }) => {
    await button(page, 'Fill').click();
    const paper = page.getByLabel('Drawing canvas');
    const box = (await paper.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await paper.dispatchEvent('wheel', { deltaY: -1000, clientX: x, clientY: y });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, box.y - 5);
    await page.mouse.up();
    expect((await worldFile(page)).world.sketch.grid.some(Boolean)).toBe(false);
});

test('paper starts without a grid and keeps the player’s grid choice', async ({ page }) => {
    await button(page, 'Drawing options').click();
    const grid = page.getByLabel('Show drawing grid');
    await expect(grid).not.toBeChecked({ timeout: 1000 });
    await grid.check();
    await button(page, 'Done').click();
    await button(page, 'Brush').click();
    await button(page, 'Drawing options').click();
    await expect(grid).toBeChecked();
});

test('Snap straightens only the requested stroke from preview through redo', async ({ page, hasTouch, browserName }) => {
    await button(page, 'Hide drawing tools').click();
    await button(page, 'Pencil').click();
    const snap = button(page, 'Snap');
    await expect(snap).toHaveAttribute('aria-pressed', 'false', { timeout: 1000 });
    for (const [width, height] of [[320, 568], [568, 320], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await expect(snap).toBeInViewport({ ratio: 1 });
        const bounds = (await snap.boundingBox())!;
        expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44);
        await picture(page, 'snap-' + width);
    }
    const pointer = browserName === 'chromium' && hasTouch ? 'touch' : 'mouse';
    await stroke(page, [[10, 10], [24, 11], [42, 10]], pointer);
    if (hasTouch) {
        await snap.tap();
    }
    else {
        await snap.press('Space');
    }
    await expect(snap).toHaveAttribute('aria-pressed', 'true');
    await stroke(page, [[10, 20], [24, 21], [42, 20]], pointer);
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.sketch.grid[11 * 64 + 24]).toBe(4);
    expect(world.sketch.grid.slice(20 * 64 + 10, 20 * 64 + 43)).toEqual(Array(33).fill(4));
    expect(world.sketch.grid.filter(Boolean)).toHaveLength(66);
});

test('Snap and Pose remain independent beside the expanded shape tools', async ({ page }) => {
    await button(page, 'Pencil').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Rectangle').click();
    const snap = button(page, 'Snap');
    for (const [width, height] of [[320, 568], [390, 780], [480, 320]]) {
        await page.setViewportSize({ width, height });
        await expect(snap).toBeInViewport({ ratio: 1, timeout: 1500 });
        await snap.click();
        await expect(snap).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Pose').click({ trial: true });
        await picture(page, 'shapes-' + width);
        await snap.click();
    }
});
