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

async function drawPanel(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Rectangle').click();
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(rect.width, rect.height) / 64;
    const x = rect.x + rect.width / 2 + step / 2;
    const y = rect.y + rect.height / 2 + step / 2;
    await page.mouse.move(x - 7 * step, y - 7 * step);
    await page.mouse.down();
    await page.mouse.move(x + 7 * step, y + 7 * step);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await button(page, 'Colour #5d83da').click();
    await page.mouse.click(x, y);
    await button(page, 'Make 3D').click();
}

async function views(page: Page, name: string) {
    for (const side of ['Left', 'Top', 'Back top left']) {
        await button(page, 'Camera').click();
        await page.getByLabel('Choose angle').selectOption(side);
        await button(page, 'Done').click();
        await expect(page.getByLabel('Camera view', { exact: true })).toHaveText(side);
        await picture(page, name + '-' + side.split(' ')[0]);
    }
}

async function traceHandle(page: Page, hasTouch: boolean, browserName: string) {
    const dialog = page.getByRole('dialog', { name: 'Draw on a grid' });
    const anchor = dialog.getByLabel('Anchor blocks');
    const depth = dialog.getByLabel('Depth blocks');
    await picture(page, 'anchor');
    const box = (await anchor.boundingBox())!;
    const position = { x: box.width / 2, y: box.height / 2 - 3 * Math.min(box.width, box.height) / 17 };
    if (hasTouch) {
        await anchor.tap({ position });
    }
    else {
        await anchor.click({ position });
    }
    await expect(dialog.getByRole('status')).toContainText('10 steps out');
    await picture(page, 'guide');
    const rect = (await depth.boundingBox())!;
    const step = Math.min(rect.width / 18, rect.height / 19);
    function point(z: number, row: number) {
        return { x: rect.x + rect.width / 2 + (z - 7.5) * step, y: rect.y + rect.height / 2 + (row - 8) * step };
    }

    await dragHandle(page, browserName === 'chromium' && hasTouch, point);
}

async function dragHandle(page: Page, useTouch: boolean, point: (z: number, row: number) => { x: number; y: number; }) {
    const dialog = page.getByRole('dialog', { name: 'Draw on a grid' });
    const apply = button(page, 'Apply');
    const start = point(5, 8);
    const model = dialog.getByLabel('Space preview');
    const before = await model.screenshot();
    async function heldStroke() {
        await expect(dialog.getByRole('status')).toContainText('20 new blocks · Out to 13');
        await expect(apply).toBeDisabled();
        await expect.poll(async () => sameFrame(page, before, await model.screenshot())).toBe(false);
        await picture(page, 'held');
        return model.screenshot();
    }
    let held: Buffer;
    const path = [[10, 8], [12, 10], [12, 13], [10, 15], [6, 15]];
    const touch = useTouch ? await page.context().newCDPSession(page) : undefined;
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(11, 8)] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await expect(apply).toBeDisabled();
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        for (const [z, row] of path) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(z, row)] });
        }
        held = await heldStroke();
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(apply).toBeEnabled();
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(11, 8)] });
        await expect(dialog.getByRole('status')).toContainText('6 new blocks');
        await expect(apply).toBeDisabled();
        await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        for (const [z, row] of path) {
            const p = point(z, row);
            await page.mouse.move(p.x, p.y);
        }
        held = await heldStroke();
        await page.mouse.up();
    }
    await expect(apply).toBeEnabled();
    await expect.poll(async () => sameFrame(page, held, await model.screenshot())).toBe(true);
}
test('draw a curved handle into depth offline', async ({ page, context, hasTouch, browserName }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await drawPanel(page);
    await views(page, 'before');
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await picture(page, 'tools');
    const open = button(page, 'Draw on a grid');
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Draw on a grid' });
    const anchor = dialog.getByLabel('Anchor blocks');
    const depth = dialog.getByLabel('Depth blocks');
    const apply = button(page, 'Apply');
    await anchor.press('Enter');
    await expect(apply).toBeDisabled();
    await depth.press('Space');
    await depth.press('ArrowRight');
    await depth.press('ArrowUp');
    await depth.press('Enter');
    await expect(dialog.getByRole('status')).toContainText('2 new blocks');
    await dialog.getByLabel('Stroke shape').selectOption('Taper');
    expect((await dialog.getByLabel('Stroke shape').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(dialog.getByRole('status')).toContainText('6 new blocks');
    await picture(page, 'taper');
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    await open.click();
    await traceHandle(page, hasTouch, browserName);
    await picture(page, 'handle');
    await expect(dialog.getByRole('status')).toContainText('20 new blocks · Out to 13');
    await button(page, 'Turn view').click();
    await picture(page, 'turned');
    await expect(apply).toBeInViewport({ ratio: 1 });
    await apply.click();
    await button(page, 'Undo').click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    await button(page, 'Redo').click();
    await button(page, 'Hide tools').click();
    await views(page, 'after');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { sketch } = (await worldFile(page)).world.objects[0];
    expect(sketch.depth).toBe(13);
    // The blue handle leaves the panel at row 29 and returns at row 36.
    const layers = [[29, 36], [29, 36], [29, 36], [29, 36], [29, 30, 36], [30, 31, 35, 36], [31, 32, 33, 34, 35]];
    const handle = layers.flatMap((rows, i) => rows.map((row) => [(6 + i) * 4096 + row * 64 + 32, 6]));
    const added = Object.entries(sketch.overrides).filter(([, ink]) => ink);
    expect(Object.fromEntries(added)).toEqual(Object.fromEntries(handle));
});

test('explain how to recover at full depth before drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await drawPanel(page);
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('End');
    await button(page, 'Draw on a grid').click();
    const dialog = page.getByRole('dialog', { name: 'Draw on a grid' });
    await dialog.getByLabel('Anchor blocks').press('Enter');
    await expect(dialog.getByRole('status')).toContainText(/full depth.*edge.*reduce thickness/i);
    await expect(button(page, 'Apply')).toBeDisabled();
    await picture(page, 'full');
    await dialog.getByLabel('Depth blocks').press('ArrowUp');
    await dialog.getByLabel('Depth blocks').press('Enter');
    await expect(dialog.getByRole('status')).toContainText('1 new block');
    await button(page, 'Clear').click();
    await expect(button(page, 'Apply')).toBeDisabled();
});

// A Chromium repaint can dither the gradient by two colour steps when the pointer is released.
function sameFrame(page: Page, first: Buffer, second: Buffer) {
    return page.evaluate(async ([a, b]) => {
        async function pixels(data: string) {
            const image = new Image();
            image.src = 'data:image/png;base64,' + data;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height);
        }
        const left = await pixels(a);
        const right = await pixels(b);
        return left.width === right.width && left.height === right.height &&
            left.data.every((value, index) => Math.abs(value - right.data[index]) <= 2);
    }, [first.toString('base64'), second.toString('base64')]);
}

test('turn a new stroke and deepen it without drawing again', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await drawPanel(page);
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Draw on a grid').click();
    await page.getByLabel('Anchor blocks').press('Enter');
    const depth = page.getByLabel('Depth blocks');
    for (const key of ['Space', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'Enter']) {
        await depth.press(key);
    }
    await button(page, 'Turn view').click();
    await button(page, 'Further out').click({ timeout: 2500 });
    const status = page.getByRole('dialog').getByRole('status');
    await expect(status).toContainText('Out to 9');
    await button(page, 'Closer in').click();
    await expect(status).toContainText('Out to 8');
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
});

test('draw across from left to right and move the starting point', async ({ page }) => {
    await page.goto('/#studio');
    await drawPanel(page);
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click({ timeout: 3000 });
    await button(page, 'Draw on a grid').click();
    const dialog = page.getByRole('dialog', { name: 'Draw on a grid' });
    await dialog.getByLabel('Anchor blocks').press('Enter');
    await button(page, 'Across').click();
    await expect(dialog.getByText('Left → Right')).toBeVisible();
    const depth = dialog.getByLabel('Depth blocks');
    await depth.press('Space');
    await depth.press('ArrowDown');
    await depth.press('ArrowRight');
    await depth.press('Enter');
    await expect(dialog.getByRole('status')).toContainText('2 new blocks');
    await button(page, 'Move start point').click();
    await dialog.getByLabel('Anchor blocks').click();
    await button(page, 'Across').click();

    const rect = (await depth.boundingBox())!;
    const step = Math.min(rect.width / 19, rect.height / 18);
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2 - 2.5 * step;
    const apply = button(page, 'Apply');
    const status = dialog.getByRole('status');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 3 * step);
    await expect(status).toContainText('3 new blocks · Out to 9');
    await page.mouse.move(x + 2 * step, y + 3 * step);
    await expect(status).toContainText('5 new blocks · Out to 9');
    await expect(apply).toBeDisabled();
    await page.mouse.up();
    await expect(apply).toBeEnabled();
    await apply.click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { sketch } = (await worldFile(page)).world.objects[0];
    const bend = [[32, 6], [32, 7], [32, 8], [33, 8], [34, 8]];
    const added = Object.entries(sketch.overrides).filter(([, ink]) => ink);
    expect(Object.fromEntries(added)).toEqual(Object.fromEntries(bend.map(([column, z]) => [
        z * 4096 + 32 * 64 + column,
        6
    ])));
});
