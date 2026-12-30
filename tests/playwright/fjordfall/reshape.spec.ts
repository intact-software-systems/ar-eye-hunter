import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import type { LibraryVersion } from '../../../apps/fjordfall/src/library/library-version.ts';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
});

interface DrawingBounds {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

async function draw(page: Page, { left, top, right, bottom }: DrawingBounds) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const unit = Math.min(rect.width, rect.height) / 64;
    const x = rect.x + rect.width / 2 - 31.5 * unit;
    const y = rect.y + rect.height / 2 - 31.5 * unit;
    await button(page, top === bottom ? 'Line' : 'Rectangle').click();
    await page.mouse.move(x + left * unit, y + top * unit);
    await page.mouse.down();
    await page.mouse.move(x + right * unit, y + bottom * unit);
    await page.mouse.up();
    if (top !== bottom) {
        await button(page, 'Fill').click();
        await page.mouse.click(x + (left + 1) * unit, y + (top + 1) * unit);
    }
}

async function mug(page: Page) {
    await draw(page, { left: 14, top: 18, right: 36, bottom: 46 });
    await button(page, 'Colour #5d83da').click();
    await draw(page, { left: 37, top: 24, right: 49, bottom: 40 });
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
}

async function point(page: Page, column: number, row: number) {
    const rect = (await page.getByLabel('Silhouette blocks').boundingBox())!;
    const step = Math.min(rect.width, rect.height) / 66;
    return { x: rect.width / 2 + (column - 31.5) * step, y: rect.height / 2 + (row - 31.5) * step };
}

async function turn(page: Page, name: string) {
    const model = page.getByLabel('Reshape preview');
    const face = await model.screenshot();
    await button(page, 'Turn view').press('Enter');
    await expect.poll(async () => face.equals(await model.screenshot())).toBe(false);
    await picture(page, name);
}

async function savedPatch(page: Page, name: string) {
    // An edit opens a private copy. Leave the active draft in its own world.
    await button(page, 'Worlds').click();
    await button(page, 'New world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await page.getByLabel('Import library file').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    const card = page.getByRole('article').filter({ has: page.getByRole('img', { name, exact: true }) });
    const download = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Copies, gifts & files' }).click();
    await card.getByRole('button', { name: 'Export library file' }).click();
    const version: LibraryVersion = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    await card.getByRole('button', { name: 'Edit a copy' }).click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Stretch').click();
    await button(page, '3D').click();
    const frame = await page.getByLabel('Reshape preview').screenshot();
    await picture(page, name.includes('Raised') ? 'raised-copy' : 'original-copy');
    await button(page, 'Cancel').click();
    return { frame, world: version.world };
}

test('raise one patch, undo it and reopen both drafts offline', async ({ page }) => {
    await mug(page);
    await button(page, 'Stretch').click();
    await button(page, 'Raise patch').click();
    await expect(button(page, 'Raise patch')).toHaveAttribute('aria-pressed', 'true');
    const before = await page.getByLabel('Reshape preview').screenshot();
    await picture(page, 'before');
    await page.getByLabel('Silhouette blocks').click({ position: await point(page, 42, 32) });
    const keep = button(page, 'Keep both');
    await expect(keep).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => before.equals(await page.getByLabel('Reshape preview').screenshot())).toBe(false);
    await picture(page, 'raised');
    await keep.click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { frame: plain, world: original } = await savedPatch(page, 'Creation 1');
    const { frame: changed, world: raised } = await savedPatch(page, 'Creation 1 · Raised');
    expect(plain.equals(changed)).toBe(false);
    expect(raised.sketch).toEqual(original.sketch);
    const originalCells = computeVolume(original.objects[0].sketch).cells;
    const raisedCells = computeVolume(raised.objects[0].sketch).cells;
    expect(raisedCells.slice(0, originalCells.length)).toEqual(originalCells);
    expect(raisedCells.length).toBe(4096 * 11);
    for (let offset = originalCells.length; offset < raisedCells.length; offset += 4096) {
        const layer = Array.from(raisedCells.slice(offset, offset + 4096));
        expect(layer).toEqual(original.sketch.grid.map((ink) => ink === 6 ? 6 : 0));
    }
});

test('punch a mug handle through six layers and drive it offline', async ({ page, hasTouch }) => {
    await mug(page);
    await picture(page, 'mug-before');
    await button(page, 'Stretch').click();
    const grid = page.getByLabel('Silhouette blocks');
    const apply = button(page, 'Apply');
    const dialog = page.getByRole('dialog', { name: 'Reshape' });
    for (const tool of ['Pinch', 'Stretch', 'Bend', 'Cut', 'Punch', 'Join']) {
        await expect(dialog.getByRole('button', { name: tool, exact: true })).toBeInViewport({ ratio: 1 });
    }
    await button(page, 'Punch').click();
    await page.getByLabel('Reshape size').selectOption('9');
    const position = await point(page, 42, 32);
    if (hasTouch) {
        await grid.tap({ position });
    }
    else {
        await grid.click({ position });
    }
    await expect(apply).toBeEnabled();
    await picture(page, 'punch');
    await turn(page, 'mug-turned');
    await apply.click();
    await picture(page, 'mug-after');
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click();
    for (const name of ['Play in world', 'Drive', 'Aqua', 'Copy here', 'Start driving']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const { grid: base, depth, overrides } = world.objects[0].sketch;
    expect(depth).toBe(6);
    for (let layer = 0; layer < depth; layer++) {
        const row = Array.from({ length: 13 }, (_, i) => {
            const pixel = 32 * 64 + 37 + i;
            return overrides[4096 * layer + pixel] ?? base[pixel];
        });
        expect(row).toEqual([6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 6, 6]);
    }
    expect(world.sketch.grid[32 * 64 + 42]).toBe(6);
});

test('protect a locked drawing layer from Punch and Remove until unlocked in Draw', async ({ page }) => {
    await draw(page, { left: 24, top: 24, right: 40, bottom: 40 });
    await button(page, 'Layers').click();
    await button(page, 'Lock layer').click();
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    const apply = button(page, 'Apply');
    const message = 'Unlock the drawing layer in Draw first.';
    async function punch() {
        await button(page, 'Shape').click();
        await button(page, 'Edit details').click();
        await button(page, 'Stretch').click();
        await button(page, 'Punch').click();
        await page.getByLabel('Silhouette blocks').click({ position: await point(page, 32, 32) });
    }
    await punch();
    await expect(apply).toBeDisabled();
    await expect(page.getByRole('dialog', { name: 'Reshape' }).getByRole('status')).toHaveText(message);
    await picture(page, 'locked-punch');
    await button(page, 'Cancel').click();
    await button(page, 'Edit six views').click();
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    await button(page, 'Remove').click();
    await views.getByLabel('Front blocks', { exact: true }).click();
    await expect(views.getByRole('status')).toHaveText(message);
    await expect(button(page, 'Undo edit')).toBeDisabled();
    await button(page, 'Done').click();

    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Unlock layer').click();
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Update creation').click();
    await punch();
    await expect(apply).toBeEnabled();
    await apply.click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { sketch } = (await worldFile(page)).world.objects[0];
    for (let layer = 0; layer < sketch.depth; layer++) {
        expect(sketch.overrides[layer * 4096 + 32 * 64 + 32]).toBe(0);
    }
});

test('bend a single block tail without breaking its connection', async ({ page, browserName, hasTouch }) => {
    await draw(page, { left: 12, top: 23, right: 28, bottom: 41 });
    await draw(page, { left: 29, top: 32, right: 48, bottom: 32 });
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await picture(page, 'tail-before');
    await button(page, 'Stretch').click();
    await button(page, 'Bend').click();
    await page.getByLabel('Reshape size').selectOption('15');
    await page.setViewportSize({ width: 568, height: 320 });
    const canvas = page.getByLabel('Silhouette blocks');
    const apply = button(page, 'Apply');
    await expect(canvas).toBeInViewport({ ratio: 1 });
    await expect(apply).toBeInViewport({ ratio: 1 });
    if (!hasTouch) {
        await canvas.focus();
        for (let i = 0; i < 36; i++) {
            await page.keyboard.press('ArrowRight');
        }
        for (let i = 0; i < 9; i++) {
            await page.keyboard.press('ArrowDown');
        }
        await page.keyboard.press('Space');
        for (let i = 0; i < 3; i++) {
            await page.keyboard.press('ArrowLeft');
        }
        for (let i = 0; i < 8; i++) {
            await page.keyboard.press('ArrowUp');
        }
        await page.keyboard.press('Enter');
    }
    else {
        const box = (await canvas.boundingBox())!;
        const tip = await point(page, 48, 32), end = await point(page, 45, 24);
        const start = { x: box.x + tip.x, y: box.y + tip.y };
        const finish = { x: box.x + end.x, y: box.y + end.y };
        if (browserName === 'chromium') {
            const session = await page.context().newCDPSession(page);
            await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
            await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [finish] });
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await session.detach();
        }
        else {
            await page.mouse.move(start.x, start.y);
            await page.mouse.down();
            await page.mouse.move(finish.x, finish.y, { steps: 8 });
            await page.mouse.up();
        }
    }
    await expect(apply).toBeEnabled();
    await picture(page, 'bend');
    await turn(page, 'tail-turned');
    await apply.press('Enter');
    await page.setViewportSize({ width: 320, height: 568 });
    await picture(page, 'tail-after');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const { grid, depth, overrides } = world.objects[0].sketch;
    expect(grid[32 * 64 + 48]).toBe(3);
    expect(depth).toBe(6);
    for (let layer = 0; layer < depth; layer++) {
        const occupied = grid.map((ink, i) => overrides[layer * 4096 + i] ?? ink);
        expect(occupied[32 * 64 + 48]).toBe(0);
        expect(occupied[24 * 64 + 45]).toBe(3);
        const connected = new Set([32 * 64 + 28]);
        for (const pixel of connected) {
            for (const next of [pixel - 1, pixel + 1, pixel - 64, pixel + 64]) {
                if (occupied[next]) {
                    connected.add(next);
                }
            }
        }
        expect(connected.size).toBe(occupied.filter(Boolean).length);
    }
});

test('reject a punch through face paint and cancel a valid preview without changing the model', async ({ page }) => {
    await mug(page);
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    await button(page, 'Face').click();
    await dialog.getByRole('button', { name: 'Colour #56e5b4', exact: true }).click();
    await dialog.getByLabel('Front blocks', { exact: true }).click();
    await button(page, 'Done').click();
    await button(page, 'Stretch').click();
    await button(page, 'Punch').click();
    const grid = page.getByLabel('Silhouette blocks');
    await grid.click({ position: await point(page, 32, 32) });
    await expect(page.getByText(/keep your face paint/)).toBeVisible();
    await expect(button(page, 'Apply')).toBeDisabled();
    await grid.click({ position: await point(page, 42, 32) });
    await expect(button(page, 'Apply')).toBeEnabled();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.values(item.sketch.faceInks ?? {})).toEqual([8]);
    expect(item.sketch.overrides).toEqual({});
});

test('preview a punch in Drawing and replace it before applying', async ({ page }) => {
    await mug(page);
    await button(page, 'Stretch').click();
    await button(page, 'Drawing').click();
    await button(page, 'Punch').click();
    await page.getByLabel('Reshape size').selectOption('9');
    const grid = page.getByLabel('Silhouette blocks');
    const body = await point(page, 24, 32);
    const handle = await point(page, 42, 32);
    const painted = () =>
        grid.evaluate((canvas, positions) => {
            if (!(canvas instanceof HTMLCanvasElement)) {
                throw new Error('Expected a drawing canvas.');
            }
            const pen = canvas.getContext('2d')!;
            return positions.map(({ x, y }) => {
                const column = Math.floor(x * canvas.width / canvas.clientWidth);
                const row = Math.floor(y * canvas.height / canvas.clientHeight);
                return pen.getImageData(column, row, 1, 1).data[3] > 0;
            });
        }, [body, handle]);
    expect(await painted()).toEqual([true, true]);
    await grid.click({ position: body });
    await expect(button(page, 'Apply')).toBeEnabled();
    expect(await painted()).toEqual([false, true]);
    await picture(page, 'drawing-body-punch');
    await grid.click({ position: handle });
    expect(await painted()).toEqual([true, false]);
    await picture(page, 'drawing-handle-punch');
});
