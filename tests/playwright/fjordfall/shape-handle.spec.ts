import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    button,
    drawSquare,
    worldFile
} from './studio-controls.ts';

async function selectPatch(model: Locator, hasTouch: boolean, position?: { x: number; y: number; }) {
    if (hasTouch) {
        await model.tap({ position });
    }
    else {
        await model.click({ position });
    }
}

test('pull a patch from the model and undo just that drag', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    const before = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Shape by touch').click({ timeout: 3000 });
    const model = page.getByLabel('Touch model');
    const box = (await model.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 32);
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: 'Pull 2' })).toBeVisible();
    await button(page, 'Keep edit').click();
    expect((await worldFile(page)).world.sketch).toEqual(before);
    await page.keyboard.press('Escape');
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);

    expect(computeVolume(world.objects[0].sketch).count).toBeGreaterThan(computeVolume(before).count);
});

test('choose a patch by keyboard, adjust and cancel without editing', async ({ page }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, step).click();
    }
    const model = page.getByLabel('Touch model');
    await model.focus();
    await model.press('ArrowRight');
    await model.press('ArrowUp');
    await expect(button(page, 'Keep edit')).toBeEnabled({ timeout: 2500 });
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
});

test('inflate both cheeks with one edit and leave a hard edge alone', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, step).click();
    }
    await page.getByLabel('Shape gesture').selectOption('Inflate', { timeout: 2600 });
    await page.getByLabel('Mirror pair').check();
    await page.getByLabel('Keep hard edges').check();
    const model = page.getByLabel('Touch model');
    const rect = (await model.boundingBox())!;
    await selectPatch(model, hasTouch, { x: rect.width * .36, y: rect.height * .5 });
    await button(page, 'Pull').click();
    await expect(page.getByLabel('Edited model')).toBeVisible();
    await button(page, 'Keep edit').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const v = computeVolume(world.objects[0].sketch);
    const raised = v.cells.slice(-4096);
    expect(raised.some((ink, i) => ink && i % 64 < 30)).toBe(true);
    expect(raised.some((ink, i) => ink && i % 64 > 33)).toBe(true);
});

test('curl a selected tip directly from the touch preview', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, step).click();
    }
    await page.getByLabel('Shape gesture').selectOption('Bend', { timeout: 2600 });
    const model = page.getByLabel('Touch model');
    const box = (await model.boundingBox())!;
    // The model fits the shorter side of the preview. Aim just inside its upper edge.
    const tip = box.height / 2 - Math.min(box.width, box.height) * .33;
    await selectPatch(model, hasTouch, { x: box.width / 2, y: tip });
    await button(page, 'Pull').click();
    await expect(button(page, 'Keep edit')).toBeEnabled();
    await button(page, 'Keep edit').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(computeVolume(world.objects[0].sketch).minRow).toBeLessThan(22);
});

test('a cancelled drag leaves the original intact on a small phone in both orientations', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, step).click();
    }
    const model = page.getByLabel('Touch model');
    const keep = button(page, 'Keep edit');
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        await expect(keep).toBeInViewport({ ratio: 1 });
        const gesture = page.getByLabel('Shape gesture');
        await expect(gesture).toBeInViewport({ ratio: 1 });
        const { width, required } = await gesture.evaluate((select: HTMLSelectElement) => {
            const width = select.offsetWidth;
            const previous = select.style.width;
            select.style.width = 'max-content';
            const required = select.offsetWidth;
            select.style.width = previous;
            return { width, required };
        });
        expect.soft(width, 'Show the whole gesture beside the native arrow').toBeGreaterThanOrEqual(required);
        const box = (await model.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(120);
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 20);
        await expect(keep).toBeEnabled();
        const handle = (await page.locator('.touch-view output').boundingBox())!;
        expect(Math.abs(handle.x + handle.width / 2 - x)).toBeGreaterThan(36);
        await model.dispatchEvent(viewport.width === 320 ? 'pointercancel' : 'pointerdown', {
            pointerId: 2,
            isPrimary: false
        });
        await page.mouse.up();
        await expect(keep).toBeDisabled();
    }
});

test('scoop a dimple from the right, undo, redo and keep the outside rim', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, name).click();
    }
    await page.getByLabel('Mirror pair').check();
    await page.getByLabel('Keep hard edges').check();
    await page.getByLabel('Shape gesture').selectOption('Recess');
    await expect(page.getByLabel('Mirror pair')).toBeChecked({ timeout: 1000 });
    await expect(page.getByLabel('Keep hard edges')).toBeChecked();
    await page.getByLabel('Shape gesture').selectOption('Inflate');
    await expect(page.getByLabel('Mirror pair')).toBeChecked();
    await expect(page.getByLabel('Keep hard edges')).toBeChecked();
    await page.getByLabel('Shape gesture').selectOption('Recess');
    await button(page, 'Right side').click();
    await selectPatch(page.getByLabel('Touch model'), hasTouch);
    await button(page, 'Deeper').click();
    await button(page, 'Deeper').click();
    await expect(page.getByLabel('Edited model')).toBeVisible();
    await expect(page.locator('.touch-view i')).toBeHidden({ timeout: 1000 });
    for (const name of ['Keep edit', 'Undo', 'Redo', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const { cells, maxX, minZ, maxZ } = computeVolume(world.objects[0].sketch);
    const top = Array.from({ length: 20 }, (_, i) => maxX + 64 * (i + 22));
    const edge = (z: number) => top.map((block) => cells[block + 4096 * z]);
    expect(edge(minZ).every(Boolean)).toBe(true);
    expect(edge(maxZ).every(Boolean)).toBe(true);
    expect(edge(Math.floor((maxZ + minZ) / 2)).some((ink) => ink === 0)).toBe(true);
});

test('drag a tip sideways, cancel and repeat by keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, name).click();
    }
    const gesture = page.getByLabel('Shape gesture');
    const model = page.getByLabel('Touch model');
    await gesture.selectOption('Bend');
    const bounds = (await model.boundingBox())!;
    const x = bounds.x + bounds.width * .86, y = bounds.y + bounds.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 48, y - 16);
    await expect(page.getByLabel('Tip detail')).toBeVisible({ timeout: 1500 });
    await expect(page.getByText(/Across 3 · Up 1/)).toBeVisible();
    await page.mouse.up();
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    await button(page, 'Shape by touch').click();
    await gesture.selectOption('Bend');
    await model.focus();
    for (let i = 0; i < 13; i++) {
        await model.press('Shift+ArrowRight');
    }
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowUp']) {
        await model.press(key);
    }
    await expect(page.getByText(/Across 3 · Up 1/)).toBeVisible();
    await button(page, 'Keep edit').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
});

test('link a bend, then unlink to keep one edge crooked', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, name).click();
    }
    await page.getByLabel('Shape gesture').selectOption('Bend');
    const mirror = page.getByLabel('Mirror pair');
    await mirror.check();
    const axis = page.getByLabel('Mirror axis');
    await expect(axis).toBeVisible();
    const model = page.getByLabel('Touch model');
    const rect = (await model.boundingBox())!;
    const x = rect.x + rect.width * .86, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 48, y);
    await page.mouse.up();
    await expect(button(page, 'Keep edit')).toBeEnabled();
    await mirror.uncheck();
    await expect(axis).toBeHidden();
    for (const name of ['Keep edit', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const shape = computeVolume(world.objects[0].sketch);
    expect(shape.minX).toBe(22);
    expect(shape.maxX).toBeGreaterThan(41);
});
