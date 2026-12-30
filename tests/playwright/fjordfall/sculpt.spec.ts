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

async function expectNoHistory(page: Page) {
    // Compact layouts hide the history pair only while both actions are disabled.
    for (const name of ['Undo', 'Redo']) {
        await expect(page.getByRole('button', { name, exact: true, includeHidden: true })).toBeDisabled();
    }
}

async function front(page: Page) {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await page.context().setOffline(true);
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Rectangle').click();
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(rect.width, rect.height) / 64;
    const x = rect.x + rect.width / 2 + step / 2, y = rect.y + rect.height / 2 + step / 2;
    await page.mouse.move(x - 7 * step, y - 7 * step);
    await page.mouse.down();
    await page.mouse.move(x + 7 * step, y + 7 * step);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await page.mouse.click(x, y);
    for (const name of ['Make 3D', 'Camera', 'Front', 'Done', 'Shape', 'Edit details', 'Sculpt']) {
        await button(page, name).click();
    }
    await picture(page, 'tools');
    return page.getByLabel('Creation workshop', { exact: true });
}

// The fixed 320px front view fits this 15-block square into 224px with the tools hidden.
async function highlighted(page: Page) {
    const image = await page.getByLabel('Creation workshop', { exact: true }).screenshot();
    return page.evaluate(async (bytes) => {
        const frame = new Image();
        frame.src = 'data:image/png;base64,' + bytes;
        await frame.decode();
        const canvas = document.createElement('canvas');
        const width = canvas.width = frame.width, height = canvas.height = frame.height;
        const pen = canvas.getContext('2d')!;
        pen.drawImage(frame, 0, 0);
        const hits: number[] = [];
        for (let row = -7; row <= 7; row++) {
            for (let column = -7; column <= 7; column++) {
                const [r, g, b] = pen.getImageData(width / 2 + column * 15, height / 2 + row * 15, 1, 1).data;
                if (g > r + 30 && b > r + 25) {
                    hits.push((32 + row) * 64 + 32 + column);
                }
            }
        }
        return hits;
    }, image.toString('base64'));
}

test('pull a local snout and undo an entire drag', async ({ page }) => {
    const stage = await front(page);
    await page.getByLabel('Brush size').selectOption('5');
    await page.getByLabel('Sculpt strength').selectOption('2');
    await button(page, 'Hide tools').click();
    await picture(page, 'before');
    const rect = (await stage.boundingBox())!;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await picture(page, 'hover');
    await expect.poll(async () => (await highlighted(page)).length).toBe(25);
    await page.mouse.down();
    await picture(page, 'pressed');
    await page.mouse.move(x + 45, y, { steps: 3 });
    await picture(page, 'drag');
    await expect.poll(async () => (await highlighted(page)).length).toBe(40);
    await page.mouse.up();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await stage.click();
    await picture(page, 'after');
    await button(page, 'Shape').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    await picture(page, 'views');
    await expect(page.getByText('1400 blocks', { exact: true })).toBeVisible();
});

test('mirror two rounded ears and keep both after offline reload', async ({ page, browserName, hasTouch }) => {
    const stage = await front(page);
    await button(page, 'Puff').click();
    await expect(page.getByLabel('Brush size')).toHaveValue('5');
    await expect(page.getByLabel('Sculpt strength')).toHaveValue('3');
    await page.getByLabel('Mirror across').selectOption({ label: 'Width' });
    await picture(page, 'ears');
    await button(page, 'Hide tools').click();
    const rect = (await stage.boundingBox())!;
    const x = rect.x + rect.width / 2 - 60, y = rect.y + rect.height / 2 - 45;
    const touch = browserName === 'chromium' && hasTouch ? await page.context().newCDPSession(page) : undefined;
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await expect.poll(async () => (await highlighted(page)).length).toBe(26);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await expect.poll(() => highlighted(page)).toEqual([]);
        await expectNoHistory(page);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    }
    else {
        await page.mouse.move(x, y);
        await page.mouse.down();
    }
    await picture(page, 'held');
    await expect.poll(async () => (await highlighted(page)).length).toBe(26);
    const ears = await highlighted(page);
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.mouse.up();
    }
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { grid, overrides, depth } = (await worldFile(page)).world.objects[0].sketch;
    expect(depth).toBe(9);
    const heights = grid.map((ink, i) =>
        Array.from({ length: depth }, (_, z) => overrides[z * 4096 + i] ?? ink).filter(Boolean).length
    );
    expect(heights.flatMap((h, i) => h > 6 ? [i] : [])).toEqual(ears);
    expect(heights[29 * 64 + 28]).toBe(9);
    expect(heights[29 * 64 + 36]).toBe(9);
    expect(heights.filter((h) => h === 9)).toHaveLength(10);
});

test('show the mirror plane over the model and clear it when switching off', async ({ page }) => {
    const stage = await front(page);
    const mirror = page.getByLabel('Mirror across');
    const read = async () => {
        const image = await stage.screenshot();
        return page.evaluate(async (bytes) => {
            const photo = new Image();
            photo.src = 'data:image/png;base64,' + bytes;
            await photo.decode();
            const canvas = document.createElement('canvas');
            canvas.width = photo.width;
            canvas.height = photo.height;
            const pen = canvas.getContext('2d')!;
            pen.drawImage(photo, 0, 0);
            return [...pen.getImageData(Math.floor(photo.width / 2), Math.floor(photo.height / 2), 1, 1).data];
        }, image.toString('base64'));
    };
    const off = await read();
    await mirror.selectOption('Width');
    await picture(page, 'mirror-width');
    expect(await read()).not.toEqual(off);
    await mirror.selectOption('Off');
    expect(await read()).toEqual(off);
});

test('read a brush away from the finger and cancel a held stroke on rotation', async ({ page }) => {
    const stage = await front(page);
    await button(page, 'Hide tools').click();
    const rect = (await stage.boundingBox())!;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const patch = page.getByRole('img', { name: 'Pull footprint' });
    await expect(patch).toBeInViewport({ ratio: 1, timeout: 1500 });
    const box = (await patch.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - y)).toBeGreaterThan(50);
    await picture(page, 'offset');
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(patch).toHaveCount(0);
    await page.mouse.up();
    await expectNoHistory(page);
    await stage.click();
    const undo = button(page, 'Undo');
    await expect(undo).toBeInViewport({ ratio: 1 });
    await picture(page, 'landscape-undo');
    await undo.click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await expect(button(page, 'Redo')).toBeEnabled();
});

test('aim a puff with keys and apply it as one reversible stroke', async ({ page }) => {
    const stage = await front(page);
    await button(page, 'Puff').click();
    await button(page, 'Hide tools').click();
    await stage.press('ArrowRight');
    await expect(page.getByRole('img', { name: 'Puff footprint' })).toBeVisible({ timeout: 1500 });
    await stage.press('Enter');
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
});

test('pinch a tip directly and open Stretch or Bend with a safe preview', async ({ page }) => {
    const stage = await front(page);
    await expect(button(page, 'Pinch')).toBeVisible({ timeout: 1500 });
    await button(page, 'Pinch').click();
    await expect(page.getByLabel('Brush size')).toHaveValue('5');
    await button(page, 'Hide tools').click();
    await stage.click();
    await button(page, 'Undo').click();
    await button(page, 'More tools').click();
    for (const name of ['Stretch', 'Bend']) {
        await button(page, name).click();
        const preview = page.getByRole('dialog', { name: 'Reshape' });
        await expect(preview.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
        await expect(button(page, 'Apply')).toBeDisabled();
        await button(page, 'Cancel').click();
        await expect(button(page, 'Undo')).toBeDisabled();
    }
});
