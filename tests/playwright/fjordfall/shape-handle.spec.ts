import { expect, test, type Page } from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    button,
    drawSquare,
    worldFile
} from './studio-controls.ts';

async function openSculpt(page: Page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const original = await canvas.elementHandle();
    await button(page, 'Sculpt').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await canvas.evaluate((node, original) => node === original, original)).toBe(true);
    const undo = button(page, 'Undo');
    return { canvas, undo };
}

async function place(page: Page) {
    for (const name of ['Done', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    return (await worldFile(page)).world.objects[0].sketch;
}

test('pull live on the workshop canvas and undo just that drag', async ({ page }) => {
    const { canvas, undo } = await openSculpt(page);
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    const before = await canvas.screenshot({ style: '.sculpt-marker { visibility:hidden }' });
    await page.mouse.down();
    await page.mouse.move(x, y - 32, { steps: 5 });
    await expect(page.getByRole('status').filter({ hasText: 'Pull 2' })).toBeVisible();
    expect(before.equals(await canvas.screenshot({ style: '.sculpt-marker { visibility:hidden }' }))).toBe(false);
    await expect(undo).toBeDisabled();
    await page.mouse.up();
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(undo).toBeDisabled();
    await button(page, 'Redo').click();
    const sketch = await place(page);
    expect(Object.keys(sketch.overrides).length).toBeGreaterThan(0);
});

test('choose a patch by keyboard, adjust and cancel without editing', async ({ page }) => {
    const { canvas, undo } = await openSculpt(page);
    await canvas.press('ArrowRight');
    await canvas.press('ArrowUp');
    await expect(page.getByRole('status').filter({ hasText: 'Pull 1' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(undo).toBeDisabled();
    await expect(button(page, 'Sculpt')).toBeVisible();
});

test('inflate both cheeks with one edit and leave a hard edge alone', async ({ page, hasTouch }) => {
    const { canvas } = await openSculpt(page);
    for (const name of ['View', 'Front', 'Sculpt', 'Inflate', 'More']) {
        await button(page, name).click();
    }
    await page.getByLabel('Mirror pair').check();
    await page.getByLabel('Keep hard edges').check();
    await button(page, 'More').click();
    const box = (await canvas.boundingBox())!;
    const position = { x: box.width / 2 - Math.min(box.width, box.height) * .14, y: box.height / 2 };
    if (hasTouch) {
        await canvas.tap({ position });
    }
    else {
        await canvas.click({ position });
    }
    await canvas.press('ArrowUp');
    await canvas.press('Enter');
    const raised = computeVolume(await place(page)).cells.slice(-4096);
    expect(raised.some((ink, i) => ink && i % 64 < 30)).toBe(true);
    expect(raised.some((ink, i) => ink && i % 64 > 33)).toBe(true);
});

test('cancel a drag on blur or lost capture in either phone orientation', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { canvas, undo } = await openSculpt(page);
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        const box = (await canvas.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(120);
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 20);
        const hint = page.getByRole('status').filter({ hasText: 'Pull 1' });
        await expect(hint).toBeVisible();
        await canvas.dispatchEvent(viewport.width === 320 ? 'blur' : 'lostpointercapture', { pointerId: 1 });
        await page.mouse.up();
        await expect(hint).toBeHidden();
        await expect(undo).toBeDisabled();
    }
});

test('scoop a dimple from the right and keep the outside rim', async ({ page }) => {
    const { canvas } = await openSculpt(page);
    await button(page, 'More').click();
    await page.getByLabel('Mirror pair').check();
    await page.getByLabel('Keep hard edges').check();
    await button(page, 'Inflate').click();
    await button(page, 'More').click();
    await expect(page.getByLabel('Mirror pair')).toBeChecked();
    await expect(page.getByLabel('Keep hard edges')).toBeChecked();
    await page.getByLabel('Shape gesture').selectOption('Recess');
    for (const name of ['More', 'View', 'Right', 'Sculpt']) {
        await button(page, name).click();
    }
    await canvas.press('ArrowUp');
    await canvas.press('ArrowUp');
    await canvas.press('Enter');
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    const { cells, maxX, minZ, maxZ } = computeVolume(await place(page));
    const top = Array.from({ length: 20 }, (_, i) => maxX + 64 * (i + 22));
    const edge = (z: number) => top.map((block) => cells[block + 4096 * z]);
    expect(edge(minZ).every(Boolean)).toBe(true);
    expect(edge(maxZ).every(Boolean)).toBe(true);
    expect(edge(Math.floor((maxZ + minZ) / 2)).some((ink) => ink === 0)).toBe(true);
});

test('bend one tip by keyboard and inspect the tip before release', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { canvas, undo } = await openSculpt(page);
    for (const name of ['View', 'Front', 'Sculpt', 'Bend', 'More']) {
        await button(page, name).click();
    }
    const mirror = page.getByLabel('Mirror pair');
    await mirror.check();
    await mirror.uncheck();
    await button(page, 'More').click();
    const tip = page.getByLabel('Tip detail');
    await canvas.press('Shift+ArrowRight');
    await expect(tip).toBeVisible();
    for (let i = 0; i < 18 && await tip.isVisible(); i++) {
        await canvas.press('Shift+ArrowRight');
    }
    await expect(tip).toBeHidden();
    await canvas.press('Shift+ArrowLeft');
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowUp']) {
        await canvas.press(key);
    }
    await expect(page.getByLabel('Tip detail')).toBeVisible();
    await expect(page.getByText(/Across 3 · Up 1/)).toBeVisible();
    await expect(undo).toBeDisabled();
    await canvas.press('Enter');
    await expect(undo).toBeEnabled();
    const shape = computeVolume(await place(page));
    // Front looks toward the drawing from behind. Screen right reaches lower grid columns.
    expect(shape.minX).toBeLessThan(22);
    expect(shape.maxX).toBe(41);
});

test('aim a one-block scarf by keyboard while settings stay open', async ({ page }) => {
    const { canvas, undo } = await openSculpt(page);
    await button(page, 'More').click();
    await page.getByLabel('Shape gesture').selectOption('Scarf');
    await canvas.press('Shift+ArrowUp');
    await expect(page.getByRole('status').filter({ hasText: 'Width 1' })).toBeVisible();
    await expect(undo).toBeDisabled();
    await canvas.press('Enter');
    await expect(undo).toBeEnabled();
    const sketch = await place(page);
    const rows = new Set(Object.keys(sketch.faceInks ?? {}).map((key) => Math.floor(Number(key) / 6 / 64) % 64));
    expect(rows.size).toBe(1);
});

test('two fingers turn an unfinished pull into a zoom without adding a history step @chromium-touch', async ({ page, hasTouch, browserName }) => {
    test.skip(browserName !== 'chromium' || !hasTouch, 'Uses Chromium touch emulation');
    const { canvas, undo } = await openSculpt(page);
    const touch = await page.context().newCDPSession(page);
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const first = { x, y: y - 32, id: 1 }, second = { x: x + 60, y, id: 2 };
    const before = await canvas.screenshot({ style: '.sculpt-marker { visibility:hidden }' });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...first, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [first] });
    await expect(page.getByRole('status').filter({ hasText: 'Pull 2' })).toBeVisible();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] });
    await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [first, { ...second, x: x + 130 }]
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    await expect(undo).toBeDisabled();
    expect(before.equals(await canvas.screenshot({ style: '.sculpt-marker { visibility:hidden }' }))).toBe(false);
    expect((await place(page)).overrides).toEqual({});
});
