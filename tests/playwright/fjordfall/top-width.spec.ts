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

async function sailboat(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 - 31.5 * cell;
    const y = box.y + box.height / 2 - 31.5 * cell;
    async function outline(points: number[][]) {
        await button(page, 'Line').click();
        for (let i = 1; i < points.length; i++) {
            const [a, b] = points[i - 1], [c, d] = points[i];
            await page.mouse.move(x + a * cell, y + b * cell);
            await page.mouse.down();
            await page.mouse.move(x + c * cell, y + d * cell);
            await page.mouse.up();
        }
    }
    await outline([[12, 37], [51, 37], [43, 45], [17, 45], [12, 37]]);
    await button(page, 'Fill').click();
    await page.mouse.click(x + 28 * cell, y + 40 * cell);
    await button(page, 'Colour #cc4144').click();
    await outline([[27, 36], [27, 14], [44, 33], [27, 33]]);
    await button(page, 'Fill').click();
    await page.mouse.click(x + 30 * cell, y + 29 * cell);
    await button(page, 'Colour #ffad3c').click();
    await outline([[24, 21], [15, 33], [24, 33], [24, 21]]);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    // A full-depth hull gives both stencils six layers to trim.
    await page.getByLabel('Shape preset').selectOption('Block');
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    const layers = Number(await depth.inputValue());
    for (let i = 0; i < Math.abs(layers - 6); i++) {
        await depth.press(layers > 6 ? 'ArrowLeft' : 'ArrowRight');
    }
    await expect(depth).toHaveValue('6');
    await button(page, 'Smooth').click();
    await button(page, 'Hide tools').click();
}

async function views(page: Page, name: string) {
    for (const side of ['Back', 'Left', 'Top', 'Front top left']) {
        await button(page, 'Camera').click();
        await page.getByLabel('Choose angle').selectOption(side);
        await button(page, 'Done').click();
        await picture(page, name + '-' + side);
    }
}

test('taper a sailboat from above with two width strokes or four freehand trims', async ({ page, context, browserName, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await sailboat(page);
    await views(page, 'before');
    await button(page, 'Shape').click();
    await expect(button(page, 'Edit details')).toHaveAttribute('aria-expanded', 'true');
    await button(page, 'Draw another view').click();
    await picture(page, 'dialog');
    const dialog = page.getByRole('dialog', { name: 'Draw another view' });
    const top = dialog.getByRole('button', { name: 'Top', exact: true });
    const front = dialog.getByLabel('Front blocks');
    await front.press('Enter');
    await top.click();
    const map = dialog.getByLabel('Top blocks');
    const apply = button(page, 'Apply');
    const width = button(page, 'Width');
    await expect(apply).toBeEnabled();
    await expect(width).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeInViewport({ ratio: .99 });
    await picture(page, 'above');
    const touch = browserName === 'chromium' && hasTouch ? await context.newCDPSession(page) : undefined;
    async function trim(start: number, row: number) {
        const box = (await map.boundingBox())!;
        // 40 columns by 6 layers plus guide and canvas margins on both sides.
        const step = Math.min(box.width / 44, box.height / 10);
        const y = box.y + box.height / 2 + (row - 3.5) * step;
        const from = box.x + box.width / 2 + (start - 20.5) * step;
        const to = box.x + box.width / 2 + 19.5 * step;
        if (touch) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to, y }] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        else {
            await page.mouse.move(from, y);
            await page.mouse.down();
            await page.mouse.move(to, y, { steps: 4 });
            await page.mouse.up();
        }
    }
    await button(page, 'Erase').click();
    await trim(28, 1);
    await trim(28, 6);
    await trim(35, 2);
    await trim(35, 5);
    await expect(apply).toBeEnabled();
    await picture(page, 'freehand');
    const preview = dialog.getByLabel('Combined preview');
    const freehand = await preview.screenshot();
    const stencil = () => map.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const trimmed = await stencil();
    await button(page, 'Restore').click();
    await width.click();
    await expect(apply).toBeEnabled();
    await trim(28, 2);
    await trim(35, 3);
    await picture(page, 'width');
    await trim(28, 1);
    await expect(apply).toBeEnabled();
    await button(page, 'Undo stroke').click();
    await expect(apply).toBeEnabled();
    await button(page, 'Right end').click();
    await expect(apply).toBeEnabled();
    await expect(button(page, 'Undo stroke')).toBeEnabled();
    await expect(dialog.getByRole('status')).toContainText('Apply combines');
    await picture(page, 'combined');
    await top.click();
    await button(page, 'Erase').click();
    expect(await stencil() === trimmed).toBe(true);
    await expect.poll(async () => freehand.equals(await preview.screenshot())).toBe(true);
    await button(page, 'Right end').click();
    await button(page, 'Undo stroke').click();
    await expect(apply).toBeEnabled();
    await top.click();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(apply).toBeInViewport({ ratio: 1 });
    await picture(page, 'landscape');
    await apply.press('Enter');
    if (touch) {
        await touch.detach();
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Hide tools').click();
    await views(page, 'after');
    for (const name of ['Play in world', 'Drive', 'Aqua', 'Copy here', 'Start driving']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const boat = world.objects[0];
    expect(boat.surface).toBe('Smooth');
    expect(boat.abilities?.enabled).toContain('Drive');
    const { grid, overrides, depth } = boat.sketch;
    expect(depth).toBe(6);
    expect(grid).toEqual(world.sketch.grid);
    for (let z = 0; z < depth; z++) {
        const actual = grid.map((ink, i) => overrides[z * 4096 + i] ?? ink);
        const expected = grid.map((ink, i) => {
            const x = i % 64;
            const removed = x >= 46 ? 2 : x >= 39 ? 1 : 0;
            return z < removed || z >= 6 - removed ? 0 : ink;
        });
        expect(actual).toEqual(expected);
    }
});
