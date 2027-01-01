import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { openDiskShapes } from './open-disk-shapes.ts';
import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';

async function openPull(page: Page, shape: 'Cube' | 'Ball') {
    if (shape === 'Cube') {
        await drawSquare(page);
        for (const label of ['Make 3D', 'Shape', 'Change shape']) {
            await button(page, label).click();
        }
    }
    else {
        await openDiskShapes(page);
    }
    for (const label of [shape, 'Use shape', shape === 'Ball' ? 'Pencil' : 'Draw in 3D']) {
        await button(page, label).click();
    }
    await expect(button(page, 'Pull')).toBeVisible({ timeout: 3000 });
    await button(page, 'Pull').click();
    return page.getByRole('complementary', { name: 'Draw in 3D' });
}

test('pull a hook from a full cube and orbit from the background without another stroke', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openPull(page, 'Cube');
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const undo = button(page, 'Undo');
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const size = Math.min(box.width, box.height);
    await page.mouse.click(x, y);
    await page.mouse.down();
    await page.mouse.move(x + .62 * size, y, { steps: 10 });
    await page.mouse.move(x + .62 * size, y - .32 * size, { steps: 8 });
    await page.mouse.move(x + .43 * size, y - .32 * size, { steps: 5 });
    await picture(page, 'hook-preview');
    await page.mouse.up();
    const before = await canvas.screenshot();
    await page.mouse.move(box.x + 15, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, y, { steps: 4 });
    await page.mouse.up();
    expect(before.equals(await canvas.screenshot())).toBe(false);
    await expect(button(page, 'Pull')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(undo).toBeEnabled();
    await button(page, 'Redo').click();
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const volume = computeVolume(world.objects[0].sketch);
    expect(volume.maxX).toBeGreaterThan(45);
    expect(volume.minRow).toBeLessThan(24);
    expect(volume.maxZ).toBe(15);
    expect(new Set(volume.cells.filter(Boolean)).size).toBe(1);
});

test('a one-pixel tap drift on a fitted full drawing leaves no preview or stroke', async ({ page }) => {
    await page.goto('/#studio');
    for (const label of ['Draw mine', 'Colour #ab74ce', 'More tools', 'Fill']) {
        await button(page, label).click();
    }
    await page.getByLabel('Drawing canvas').click();
    for (const label of ['Make 3D', 'Shape', 'Draw in 3D', 'Pull']) {
        await button(page, label).click();
    }
    await page.setViewportSize({ width: 480, height: 320 });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const before = await canvas.screenshot();
    await page.mouse.move(x + 1, y);
    const preview = await canvas.screenshot();
    await page.mouse.up();
    expect.soft(before.equals(preview)).toBe(true);
    await expect(button(page, 'Undo')).toBeDisabled({ timeout: 2000 });
    await canvas.press('ArrowRight');
    await canvas.press('Enter');
    await expect(button(page, 'Undo')).toBeEnabled();
});

test('pulling past the edge cancels without turning the model on continued drag', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const tools = await openPull(page, 'Cube');
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    for (let i = 0; i < 6; i++) {
        await canvas.press('-');
    }
    const box = (await canvas.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    const before = await canvas.screenshot();
    await page.mouse.move(box.x + box.width * .95, y, { steps: 18 });
    await expect(tools.getByRole('status')).toContainText(/edge/i);
    await page.mouse.up();
    await expect(button(page, 'Undo')).toBeEnabled();
    expect(before.equals(await canvas.screenshot())).toBe(true);
});

async function checkTools(tools: Locator) {
    for (const control of await tools.getByRole('button').all()) {
        await expect(control).toBeInViewport({ ratio: .99 });
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(await control.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
}

test.describe('touch pull', () => {
    test.use({ hasTouch: true });
    test('ignore interruptions, then grow a rounded arm from a ball @chromium-touch', async ({ page }) => {
        const tools = await openPull(page, 'Ball');
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        for (const [width, height] of [[320, 568], [480, 320]]) {
            await page.setViewportSize({ width, height });
            await checkTools(tools);
            await picture(page, 'tools-' + width);
        }
        const box = (await canvas.boundingBox())!;
        const initial = await canvas.screenshot();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const touch = await page.context().newCDPSession(page);
        const first = { x, y, id: 1 };
        const end = { ...first, x: x + 115 };
        for (const interruption of ['cancel', 'second finger', 'finish']) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
            if (interruption === 'finish') {
                for (const [dx, dy] of [[128, 10], [132, 26], [125, 42], [107, 48], [95, 42], [93, 30]]) {
                    await touch.send('Input.dispatchTouchEvent', {
                        type: 'touchMove',
                        touchPoints: [{ ...first, x: x + dx, y: y + dy }]
                    });
                }
            }
            if (interruption === 'second finger') {
                await touch.send('Input.dispatchTouchEvent', {
                    type: 'touchStart',
                    touchPoints: [end, { x, y, id: 2 }]
                });
            }
            await touch.send('Input.dispatchTouchEvent', {
                type: interruption === 'cancel' ? 'touchCancel' : 'touchEnd',
                touchPoints: []
            });
            if (interruption !== 'finish') {
                expect(initial.equals(await canvas.screenshot())).toBe(true);
            }
        }
        await touch.detach();
        expect(initial.equals(await canvas.screenshot())).toBe(false);
        await picture(page, 'arm');
        await button(page, 'Done').click();
        await button(page, 'Place in world').click();
        await button(page, 'Place').click();
        const { world } = await worldFile(page);
        expect(world.objects[0].surface).toBe('Smooth');
        expect(computeVolume(world.objects[0].sketch).maxX).toBeGreaterThan(44);
    });
});

test('choose a solid, resize by dragging, and place the whole cube', async ({ page }) => {
    const tools = await openPull(page, 'Cube');
    const shape = tools.getByRole('combobox', { name: 'Pull shape' });
    await expect(shape).toHaveValue('Curl', { timeout: 2000 });
    await shape.focus();
    await shape.press('End');
    await expect(shape).toHaveValue('Cylinder');
    for (const [width, height] of [[320, 568], [480, 320], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        await checkTools(tools);
        await expect(shape).toBeInViewport({ ratio: .99 });
        expect((await shape.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await picture(page, 'solid-' + width);
    }
    await page.setViewportSize({ width: 1366, height: 768 });
    await shape.selectOption('Cube');
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const size = Math.min(box.width, box.height);
    const undo = button(page, 'Undo');
    await page.mouse.click(x, y);
    await page.mouse.down();
    const before = await canvas.screenshot();
    await page.mouse.move(x + .4 * size, y);
    const large = await canvas.screenshot();
    expect(large.equals(before)).toBe(false);
    await page.mouse.move(x + .22 * size, y);
    const small = await canvas.screenshot();
    expect(small.equals(large)).toBe(false);
    expect(small.equals(before)).toBe(false);
    await page.mouse.move(x, y);
    await page.mouse.up();
    expect(before.equals(await canvas.screenshot())).toBe(true);
    await page.mouse.down();
    await page.mouse.move(x + .32 * size, y, { steps: 6 });
    await picture(page, 'cube-preview');
    await page.mouse.up();
    await button(page, 'Undo').click();
    await expect(undo).toBeEnabled();
    await button(page, 'Redo').click();
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const volume = computeVolume(world.objects[0].sketch);
    const side = volume.maxX - volume.minX + 1 - 16;
    expect(side).toBeGreaterThan(4);
    expect(volume.count).toBe(16 ** 3 + side ** 3);
});

test('keep the selected solid after turning and pull with the keyboard', async ({ page }) => {
    const tools = await openPull(page, 'Cube');
    const shape = tools.getByRole('combobox', { name: 'Pull shape' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await shape.selectOption('Ball');
    await button(page, 'Turn').click();
    await canvas.press('ArrowRight');
    await button(page, 'Pull').click();
    await expect(shape).toHaveValue('Ball', { timeout: 1500 });
    const original = await canvas.screenshot();
    for (let i = 0; i < 6; i++) {
        await canvas.press('ArrowRight');
    }
    await canvas.press('Enter');
    expect(original.equals(await canvas.screenshot())).toBe(false);
    await picture(page, 'keyboard-ball');
});

test.describe('solid touch', () => {
    test.use({ hasTouch: true });
    test('pull a cylinder by touch and undo in Create @chromium-touch', async ({ page }) => {
        const tools = await openPull(page, 'Cube');
        await tools.getByRole('combobox', { name: 'Pull shape' }).selectOption('Cylinder');
        await page.setViewportSize({ width: 480, height: 320 });
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        // Shared history floats over the canvas at this width. Compare the model without its changing Redo icon.
        const history = [button(page, 'Undo'), button(page, 'Redo')];
        const original = await canvas.screenshot({ mask: history });
        const box = (await canvas.boundingBox())!;
        const first = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
        const touch = await page.context().newCDPSession(page);
        // A machine-speed swipe can make Chromium suppress the click on the next tap.
        // Model a 250 ms drag and a 150 ms hold before lifting the finger.
        const releaseSeconds = Date.now() / 1000;
        await touch.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            timestamp: releaseSeconds - 0.4,
            touchPoints: [first]
        });
        await touch.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            timestamp: releaseSeconds - 0.15,
            touchPoints: [{ ...first, x: first.x + 40 }]
        });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: releaseSeconds, touchPoints: [] });
        await touch.detach();
        const undo = button(page, 'Undo');
        expect(original.equals(await canvas.screenshot({ mask: history }))).toBe(false);
        await picture(page, 'touch-cylinder');
        await button(page, 'Undo').tap();
        await expect(button(page, 'Redo')).toBeEnabled({ timeout: 1500 });
        expect(original.equals(await canvas.screenshot({ mask: history }))).toBe(true);
        await button(page, 'Redo').tap();
        await expect(undo).toBeEnabled();
    });
});

test('pull with arrows from an empty centre across a hollow square', async ({ page }) => {
    await page.goto('/#studio');
    for (const label of ['Draw mine', 'More tools', 'Rectangle']) {
        await button(page, label).click();
    }
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + cell / 2;
    const y = box.y + box.height / 2 + cell / 2;
    await page.mouse.move(x - 9 * cell, y - 9 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 9 * cell, y + 9 * cell);
    await page.mouse.up();
    for (const label of ['Make 3D', 'Cancel preview', 'Shape', 'Draw in 3D', 'Pull']) {
        await button(page, label).click();
    }
    const tools = page.getByRole('complementary', { name: 'Draw in 3D' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const undo = button(page, 'Undo');
    const status = tools.getByRole('status');
    await canvas.press('ArrowRight');
    await expect(status).toContainText(/find paint/i);
    await canvas.press('Enter');
    await expect(undo).toBeDisabled();
    await expect(button(page, 'Turn')).toBeEnabled();

    for (const direction of ['ArrowRight', 'ArrowLeft']) {
        // Sweep a board width. Perspective shortens the projected steps beyond the model.
        for (let step = 0; step < 64; step++) {
            await canvas.press(direction);
        }
        await expect(status).toContainText(/edge/i);
    }
    await canvas.press('Enter');
    await expect(undo).toBeDisabled();

    for (let step = 0; step < 15; step++) {
        await canvas.press('ArrowRight');
    }
    await canvas.press('Enter');
    await expect(undo).toBeEnabled({ timeout: 2000 });
    await button(page, 'Done').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const volume = computeVolume(world.objects[0].sketch);
    expect(volume.maxX).toBeGreaterThan(41);
    expect(volume.count).toBeGreaterThan(72 * 6);
});
