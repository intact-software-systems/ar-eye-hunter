import { expect, test } from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { starterVariation } from '../../../apps/fjordfall/src/layers/editable-starters.ts';
import { loseGraphicsContext, workshopFrame } from './rendering-checks.ts';
import {
    button,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test('recover offline edits then transfer a tested creation without carrying the private workspace', async ({ page, browser, baseURL }) => {
    await page.goto('/#studio');
    await expect(button(page, 'Draw mine')).toBeVisible();
    await page.context().setOffline(true);
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Top').click();
    await button(page, 'Done').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('End');
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Try Drive').click();
    await button(page, 'Restart').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.context().setOffline(false);
    await page.reload();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Top');
    await button(page, 'Shape').click();
    await expect(page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('16');
    const privateCopy = await worldFile(page);
    expect(privateCopy.world.objects).toHaveLength(0);
    await button(page, 'Close').click();
    const chooseSpot = button(page, 'Choose spot');
    await expect(chooseSpot).toHaveCSS('background-color', 'rgb(96, 237, 195)', { timeout: 1800 });
    await expect(button(page, 'Play in world')).not.toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await chooseSpot.click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'Height' }).fill('1');
    await expect(button(page, 'Place')).toBeDisabled();
    await expect(page.getByText('Choose land or a road for this movement.')).toBeVisible();
    await button(page, 'Try nearby land').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { file, world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Drive'] }, sketch: { depth: 16 } }]);
    expect(world.objects[0].height ?? 0).toBe(0);
    const other = await browser.newPage({ baseURL });
    try {
        await other.goto('/#studio');
        await button(other, 'Worlds').click();
        await other.getByLabel('Import world').setInputFiles(file);
        await button(other, 'Creation 1').click();
        await button(other, 'Edit creation').click();
        await button(other, 'Shape').click();
        await expect(other.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('16');
        await button(other, 'Discard edits').click();
        expect((await worldFile(other)).world.objects).toEqual(world.objects);
    }
    finally {
        await other.close();
    }
});

test('keep the draft status, depth and next steps easy to reach after Make 3D', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const playInWorld = button(page, 'Play in world');
    const chooseSpot = button(page, 'Choose spot');
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await expect(playInWorld).toHaveCSS('background-color', 'rgb(96, 237, 195)', { timeout: 1800 });
    await expect(chooseSpot).not.toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(page.getByText('Draft saved', { exact: true })).toBeInViewport();
    await button(page, 'Shape').click();
    await expect(depth).toBeInViewport({ ratio: 1 });
    await expect(playInWorld).toBeInViewport({ ratio: 1 });
    await picture(page, 'create-actions');
    await page.getByLabel('Object name').fill('Harbour trout');
    await page.getByLabel('Object name').press('Enter');
    await button(page, 'Paint').click();
    await page.getByLabel('Mirror across').scrollIntoViewIfNeeded();
    await expect(playInWorld).toBeInViewport({ ratio: 1 });
    await expect(chooseSpot).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Hide tools')).toBeInViewport({ ratio: 1 });
    await playInWorld.click();
    await button(page, 'Cancel').click();
    await button(page, 'Hide tools').click();
    await expect(playInWorld).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('Mirror across')).toBeHidden();
    await button(page, 'Paint').click();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Object name')).toHaveValue('Harbour trout');
    await chooseSpot.click();
    await button(page, 'Place here').click();
    expect((await worldFile(page)).world.objects[0].name).toBe('Harbour trout');
});

test('keep all four workshop categories together and depth reachable on a small phone', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    for (const viewport of [page.viewportSize()!, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        const shape = (await button(page, 'Shape').boundingBox())!;
        for (const name of ['Shape', 'Paint', 'Parts', 'Powers']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1 });
            const box = (await button(page, name).boundingBox())!;
            if (viewport.width > viewport.height) {
                expect(box.x).toBeCloseTo(shape.x);
            }
            else {
                expect(box.y).toBeCloseTo(shape.y);
            }
        }
        if (viewport.width === 320) {
            const stage = page.getByLabel('Creation workshop');
            const height = (await stage.boundingBox())!.height;
            await button(page, 'Shape').click();
            await expect(depth).toBeInViewport({ ratio: 1, timeout: 1200 });
            await picture(page, 'create-compact');
            expect((await stage.boundingBox())!.height).toBeLessThan(height);
            await button(page, 'Hide tools').click();
            await expect.poll(async () => (await stage.boundingBox())!.height).toBeCloseTo(height);
        }
        await expect(button(page, 'Play in world')).toBeInViewport({ ratio: 1 });
    }
});

test('draw a new layer, protect it, change its extrusion and update the 3D draft', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Add layer').click();
    const depth = page.getByRole('combobox', { name: 'Layer depth', exact: true });
    await depth.selectOption('2');
    await page.getByLabel('Extrude from').selectOption('Back');
    await page.getByLabel('Layer offset').selectOption('1');
    await button(page, 'Done').click();
    await button(page, 'Colour #cc4144').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Layers').click();
    await expect(page.getByText('1 painted pixel', { exact: true })).toBeVisible();
    await button(page, 'Lock layer').click();
    await picture(page, 'drawing-layers');
    await button(page, 'Done').click();
    await button(page, 'Eraser').click();
    await page.getByLabel('Drawing canvas').click();
    await expect(page.getByRole('alert')).toContainText('Unlock');
    await page.reload();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await expect(button(page, 'Unlock layer')).toBeVisible();
    await expect(depth).toHaveValue('2');
    await expect(page.getByLabel('Layer offset')).toHaveValue('1');
    await button(page, 'Unlock layer').click();
    await button(page, 'Hide layer').click();
    await button(page, 'Show layer').click();
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await depth.selectOption('8');
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Update creation').click();
    await button(page, 'Shape').click();
    await expect(page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('9');
    await button(page, 'Undo').click();
    await expect(page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('6');
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await expect(page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('9');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].sketch.depth).toBe(9);
    expect(world.objects[0].sketch).not.toHaveProperty('layers');
});

test('reorder, duplicate and clear just one drawing layer without losing the original', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Duplicate layer').click();
    await button(page, 'Move down').click();
    await button(page, 'Clear layer').click({ timeout: 1500 });
    await expect(page.getByText('0 painted pixels')).toBeVisible();
    await button(page, 'Delete layer').click();
    await button(page, 'Add layer').click();
    await expect(page.getByRole('button', { name: /^Layer 2 / })).toHaveCount(1);
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop')).toBeVisible();
});

test('mirror one five pixel brush dab, undo and redo once, then export the same drawing', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Brush').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Stroke width').selectOption('5');
    await page.getByLabel('Drawing symmetry').selectOption('Both');
    await page.getByLabel('Show drawing grid').uncheck();
    await button(page, 'Done').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const size = Math.min(box.width, box.height);
    await canvas.click({ position: { x: box.width / 2 - size / 4, y: box.height / 2 - size / 4 } });
    await button(page, 'Undo').click();
    await expect(button(page, 'Clear')).toHaveCount(0);
    await button(page, 'Redo').click();
    await button(page, 'Drawing options').click();
    await expect(page.getByLabel('Show drawing grid')).not.toBeChecked();
    await button(page, 'Fit drawing').click();
    await expect(button(page, 'Make 3D')).toBeInViewport({ ratio: 1 });
    expect((await worldFile(page)).world.sketch.grid.filter(Boolean)).toHaveLength(100);
});

test('keep drawing controls in reach on a small phone and centre the canvas again after zooming', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const canvas = page.getByLabel('Drawing canvas');
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        const box = (await canvas.boundingBox())!;
        await canvas.click();
        expect.soft((await button(page, 'Enter world').boundingBox())!.y).toBeLessThan(15);
        if (viewport.width === 320) {
            await expect.soft(button(page, 'Eraser')).toBeInViewport({ ratio: 1, timeout: 1200 });
            await button(page, 'More tools').click();
        }
        for (const name of ['Clear', 'Drawing options', 'Layers', 'Make 3D']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 1400 });
        }
        await canvas.dispatchEvent('wheel', {
            deltaY: -2000,
            clientX: box.x + box.width / 2,
            clientY: box.y + box.height / 2
        });
        await button(page, 'Drawing options').click();
        await button(page, 'Fit drawing').click();
        await picture(page, 'board-' + viewport.width);
        await button(page, 'Clear').click();
    }
    const area = (await canvas.boundingBox())!;
    const size = Math.min(area.width, area.height);
    await canvas.click({ position: { x: area.width / 2 - size * 0.4, y: area.height / 2 - size * 0.4 } });
    expect((await worldFile(page)).world.sketch.grid.findIndex(Boolean)).toBe(390);
});

test('copy a selected mark, cancel a preview and undo the whole transformation once', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    for (const offset of [-10, 10]) {
        await canvas.click({ position: { x: box.width / 2 + (offset + 0.5) * step, y: box.height / 2 + step * 0.5 } });
    }
    const edit = async () => {
        await button(page, 'Drawing options').click();
        await button(page, 'Select area').click();
        const preview = page.getByLabel('Selection preview');
        const size = (await preview.boundingBox())!.width;
        await preview.click({ position: { x: size * 22.5 / 64, y: size * 32.5 / 64 } });
        await button(page, 'Copy').click();
        await button(page, 'Right one pixel').click();
    };
    await edit();
    await button(page, 'Cancel').click();
    await edit();
    await picture(page, 'drawing-selection');
    await button(page, 'Apply selection').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid.filter(Boolean)).toHaveLength(3);
    expect(grid[2071]).toBeTruthy();
    expect(grid[2091]).toBe(0);
});

test('drag to select, warn before replacing different ink and discard the preview when closed', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const mark = (offset: number) =>
        canvas.click({ position: { x: box.width / 2 + (offset + 0.5) * step, y: box.height / 2 + step * 0.5 } });
    await mark(0);
    await page.getByRole('button', { name: /^Colour / }).first().click();
    await mark(1);
    await button(page, 'Drawing options').click();
    await button(page, 'Select area').click();
    const preview = page.getByLabel('Selection preview');
    const rect = (await preview.boundingBox())!;
    const x = rect.x + rect.width * 32.5 / 64;
    await page.mouse.move(x, rect.y + rect.height * 36 / 64);
    await page.mouse.down();
    await page.mouse.move(x, rect.y + rect.height * 31 / 64);
    await page.mouse.up();
    await button(page, 'Right one pixel').click();
    await expect(button(page, 'Replace paint')).toBeEnabled({ timeout: 1500 });
    await expect(button(page, 'Apply selection')).toHaveCount(0);
    await button(page, 'Cancel').click();
    await expect(preview).toHaveCount(0, { timeout: 1200 });
    expect((await worldFile(page)).world.sketch.grid.filter(Boolean)).toHaveLength(2);
});

test('flip the whole trout with the keyboard and undo to recover its original colours', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').press('Enter');
    await button(page, 'Select area').press('Enter');
    await button(page, 'Flip').press('Space');
    await expect(button(page, 'Apply selection')).toBeEnabled();
    await picture(page, 'flip-trout');
    await button(page, 'Apply selection').press('Enter');
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid).toEqual(createTrout().grid);
});

test('preview outline repair, undo it and fill the repaired shape without a leak', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = (n: number) => box.x + box.width / 2 + (n + .5) * step;
    const y = (n: number) => box.y + box.height / 2 + (n + .5) * step;
    await button(page, 'Rectangle').click();
    await page.mouse.move(x(-12), y(-12));
    await page.mouse.down();
    await page.mouse.move(x(12), y(12));
    await page.mouse.up();
    await button(page, 'Eraser').click();
    await page.mouse.click(x(0), y(-12));
    const preview = async () => {
        await button(page, 'Drawing options').click();
        await button(page, 'Repair outline').click();
        await expect(page.getByText('1 gap found')).toBeVisible();
    };
    await preview();
    await button(page, 'Cancel').click();
    await preview();
    await picture(page, 'repair-outline');
    await button(page, 'Close gaps').click();
    await button(page, 'Undo').click();
    await preview();
    await button(page, 'Cancel').click();
    await button(page, 'Redo').click();
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Fill').click();
    await canvas.click();
    expect((await worldFile(page)).world.sketch.grid.filter(Boolean)).toHaveLength(625);
});

test('orbit the live drawing, see a stroke before lifting the pen and recover the view without painting', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Live 3D preview').check();
    await button(page, 'Done').click();
    const model = page.getByLabel('Rotate drawing in 3D');
    await expect(model).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('44 × 16 × 6')).toBeVisible();
    const first = await model.screenshot();
    await model.press('ArrowRight');
    await expect.poll(async () => (await model.screenshot()).equals(first)).toBe(false);
    await button(page, 'Reset preview').click();
    await expect.poll(async () => (await model.screenshot()).equals(first)).toBe(true);
    await picture(page, 'live-drawing');
    const bounds = (await model.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + bounds.height * .7);
    await page.mouse.up();
    await expect.poll(async () => (await model.screenshot()).equals(first)).toBe(false);
    const board = (await page.getByLabel('Drawing canvas').boundingBox())!;
    await page.mouse.move(
        board.x + board.width / 2,
        board.y + board.height / 2 - Math.min(board.width, board.height) * .4
    );
    await page.mouse.down();
    await expect(page.getByText('44 × 16 × 6')).toHaveCount(0);
    await page.mouse.up();
    await button(page, 'Undo').click();
    await expect(page.getByText('44 × 16 × 6')).toBeVisible();
    await model.evaluate(loseGraphicsContext);
    await expect(page.getByText('Preview paused')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await expect(page.getByText('44 × 16 × 6')).toBeVisible();
    await button(page, 'Hide preview').click();
    await expect(model).toHaveCount(0);
    expect((await worldFile(page)).world.sketch.grid).toEqual(createTrout().grid);
});

test('explain preview rotation and avoid resizing the graphics buffer on every turn', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Live 3D preview').check();
    await button(page, 'Done').click();
    const model = page.getByLabel('Rotate drawing in 3D');
    await expect(page.getByText('44 × 16 × 6')).toBeVisible();
    await model.screenshot();
    const updates = await model.evaluate(async (node) => {
        let changes = 0;
        const observer = new MutationObserver((entries) => {
            changes += entries.length;
        });
        observer.observe(node, { attributes: true, attributeFilter: ['width', 'height'] });
        node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        observer.disconnect();
        return changes;
    });
    expect.soft(updates).toBe(0);
    await expect.soft(page.getByText('Drag to rotate')).toBeVisible({ timeout: 1200 });
    await page.setViewportSize({ width: 320, height: 568 });
    await model.evaluate(loseGraphicsContext);
    await expect(page.getByText('Preview paused')).toBeVisible({ timeout: 1600 });
    await expect(button(page, 'Hide preview')).toBeInViewport({ ratio: 1 });
});

test('six workshop views update together and share undo with the 3D editor', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    for (const side of ['Front', 'Back', 'Right', 'Left', 'Top', 'Bottom']) {
        await expect(dialog.getByLabel(side + ' blocks', { exact: true })).toBeInViewport({ ratio: 1 });
    }
    const count = createTrout().grid.filter(Boolean).length * 6;
    await expect(dialog.getByText(count + ' blocks')).toBeVisible();
    await picture(page, 'six-views');
    await dialog.getByRole('button', { name: 'Raise', exact: true }).click();
    await dialog.getByLabel('Front blocks', { exact: true }).click();
    await expect(dialog.getByText((count + 1) + ' blocks')).toBeVisible();
    await button(page, 'Undo edit').click();
    await expect(dialog.getByText(count + ' blocks')).toBeVisible();
    await button(page, 'Redo edit').click();
    await button(page, 'Expand Right').click();
    await picture(page, 'single-view');
    await button(page, 'All views').click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await expect(depth).toHaveValue('7');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('6');
    await button(page, 'Redo').click();
    await expect(depth).toHaveValue('7');
});

test('keep dark edges visible and all views reachable when turning a small phone', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    const top = dialog.getByLabel('Top blocks', { exact: true });
    const contrast = await top.evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let edges = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] > 90 && pixels[i + 1] > 115) {
                edges++;
            }
        }
        return edges;
    });
    expect.soft(contrast).toBeGreaterThan(30);
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        await picture(page, 'projections-' + viewport.width);
        await expect.soft(dialog.getByLabel('Bottom blocks', { exact: true })).toBeInViewport({
            ratio: 1,
            timeout: 1100
        });
        await expect.soft(dialog.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1, timeout: 1100 });
    }
});

test('retain the keyboard block cursor between consecutive edits in a projection', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    await dialog.getByRole('button', { name: 'Colour #cc4144' }).click();
    const top = dialog.getByLabel('Top blocks', { exact: true });
    await top.press('ArrowRight');
    await top.press('Enter');
    await top.press('ArrowRight');
    await top.press('Enter');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    expect(Object.values((await worldFile(page)).world.objects[0].sketch.overrides)).toEqual([4, 4]);
});

test('a second finger changing the tool cannot turn an unfinished paint stroke into a removal', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    const front = dialog.getByLabel('Front blocks', { exact: true });
    const box = (await front.boundingBox())!;
    const count = createTrout().grid.filter(Boolean).length * 6;
    await dialog.getByRole('button', { name: 'Colour #cc4144' }).click();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .57, box.y + box.height / 2);
    await dialog.getByRole('button', { name: 'Remove', exact: true }).dispatchEvent('click');
    await page.mouse.up();
    await expect(dialog.getByText(count + ' blocks')).toBeVisible({ timeout: 1200 });
    await expect(button(page, 'Undo edit')).toBeEnabled();
    await button(page, 'Undo edit').click();
    await expect(button(page, 'Undo edit')).toBeDisabled();
});

test('shuffle an editable starter without losing earlier art, resume and undo a stroke on its own layer', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Car').click();
    await button(page, 'Shuffle').click();
    await picture(page, 'starters');
    await button(page, 'Original').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').click();
    await button(page, 'Ideas').click();
    await button(page, 'Tree').click();
    await button(page, 'Add as layer').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'More tools').click();
    await expect(button(page, 'Layers')).toContainText('2');
    await button(page, 'Colour #cc4144').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Undo').click();
    const { world } = await worldFile(page);
    expect(world.sketch.layers?.[0].grid).toEqual(starterVariation('Car', 0).grid);
    expect(world.sketch.layers?.[1].grid).toEqual(starterVariation('Tree', 0).grid);
});

test('cancel a starter on a compact phone with no mark left in history', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await expect.soft(button(page, 'Use starter')).toBeInViewport({ ratio: 1, timeout: 1200 });
    }
    await button(page, 'Cancel').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await expect(button(page, 'Draw mine')).toBeInViewport();
});

test('sample a textured colour, recall it after reload and remove it without painting', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const finish = page.getByLabel('Material', { exact: true });
    await finish.selectOption({ label: 'Timber' });
    await button(page, 'Brush').click();
    await page.getByLabel('Drawing canvas').click();
    await finish.selectOption({ label: 'Glass' });
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Colours and surfaces').click();
    await page.getByLabel('Eyedropper preview').click();
    await button(page, 'Save favourite').click();
    await expect(button(page, 'Favourite Timber #f56726')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(finish).toHaveValue('3');
    await page.reload();
    await button(page, 'Colours and surfaces').click();
    await button(page, 'Favourite Timber #f56726').click();
    await button(page, 'Use material').click();
    await expect(finish).toHaveValue('1');
    await expect(button(page, 'Colour #f56726')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Colours and surfaces').click();
    await button(page, 'Remove favourite').click();
    await expect(button(page, 'Favourite Timber #f56726')).toHaveCount(0);
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.sketch.grid.filter(Boolean)).toEqual(Array(9).fill(19));
});

test('sample a different view in Create without changing the model', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await button(page, 'Colours and surfaces').click();
    await page.getByLabel('Sample view').selectOption('Top');
    await page.getByLabel('Eyedropper preview').click();
    await button(page, 'Save favourite').click();
    await expect(button(page, 'Favourite Paint #12151c')).toBeVisible();
    await page.getByLabel('Sample view').selectOption('Front');
    await picture(page, 'material-picker');
    await button(page, 'Use material').click();
    await expect(button(page, 'Colour #12151c')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
});

test('show readable surface names in the picker and keep it available inside small landscape projections', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Colours and surfaces')).toBeInViewport({ ratio: 1, timeout: 1400 });
    await button(page, 'Colours and surfaces').click();
    const dialog = page.getByRole('dialog', { name: 'Colours and surfaces' });
    await expect(dialog.getByText('Orange · Paint')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Used Paint #f56726' })).toHaveText('Paint');
    await expect(button(page, 'Use material')).toBeInViewport({ ratio: 1 });
    await picture(page, 'compact-picker');
    await button(page, 'Cancel').click();
    await expect(button(page, 'Expand Front')).toBeVisible();
});

test('preview a custom repeating pattern on the drawing, cancel it, then apply and undo in one step', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    const open = async () => {
        await button(page, 'Drawing options').click();
        await button(page, 'Pixel patterns').click();
    };
    await open();
    await page.getByLabel('Pattern preset').selectOption('Stripes');
    await button(page, 'Rotate pattern').click();
    await page.getByLabel('Pattern scale').selectOption('2');
    await button(page, 'Cancel').click();
    await button(page, 'Done').click();
    await open();
    await page.getByLabel('Pattern preset').selectOption('Checks');
    await button(page, 'Edit tile').click();
    await page.getByLabel('Tile colour').selectOption({ label: 'Mint' });
    await page.getByLabel('Tile surface').selectOption('Steel');
    await button(page, 'Tile 1, 1').click();
    await expect.soft(button(page, 'Tile 4, 4')).toBeInViewport({ ratio: 1, timeout: 1200 });
    await expect.soft(button(page, 'Tile 1, 1')).toHaveAccessibleDescription('Mint · Steel', { timeout: 1200 });
    await picture(page, 'pixel-pattern');
    await button(page, 'Apply pattern').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.sketch.grid.filter(Boolean)).toHaveLength(createTrout().grid.filter(Boolean).length);
    expect(world.sketch.grid).toContain(40);
});

test('stamp a surface on one visible block from the workshop, undo and redo, then place', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await button(page, 'Pixel patterns').click();
    await page.getByLabel('Pattern scope').selectOption('One');
    await page.getByLabel('Pattern preset').selectOption('Solid');
    await page.getByLabel('Change material').selectOption('Surface');
    await page.getByLabel('Tile surface').selectOption('Timber');
    await page.getByLabel('Pattern preview').click();
    await expect(page.getByText('1 block changes')).toBeVisible();
    await button(page, 'Apply pattern').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const inks = Object.values((await worldFile(page)).world.objects[0].sketch.overrides);
    expect(inks).toHaveLength(1);
    expect(inks[0]).toBeGreaterThan(16);
    expect(inks[0]).toBeLessThanOrEqual(32);
});

test('reuse a pattern after reload, transfer a copy through My library and delete just the selected copy', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    const open = async () => {
        await button(page, 'Drawing options').click();
        await button(page, 'Pixel patterns').click();
    };
    await open();
    await page.getByLabel('Pattern preset').selectOption('Spots');
    await page.getByLabel('Tile surface').selectOption('Steel');
    await page.getByLabel('Pattern scale').selectOption('3');
    await button(page, 'My patterns').click();
    await page.getByLabel('Pattern name').fill('Reef');
    await button(page, 'Save pattern').click();
    await expect(page.getByText('Reef', { exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await button(page, 'Export Reef').click();
    const path = await (await download).path();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'My patterns').click();
    await page.getByLabel('Import pattern').setInputFiles(path);
    await expect(page.getByText('Preview · Reef')).toBeVisible();
    await button(page, 'Save a copy').click();
    await expect(button(page, 'Export Reef')).toHaveCount(2);
    await button(page, 'Delete Reef').first().click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('Pattern deleted.', { exact: true })).toBeVisible();
    await expect(button(page, 'Export Reef')).toHaveCount(1);
    await page.reload();
    await button(page, 'More tools').click();
    await open();
    await button(page, 'My patterns').click();
    await expect(button(page, 'Use Reef')).toHaveCount(1);
    await picture(page, 'pattern-library');
    await page.getByLabel('Pattern name').fill('Coral');
    await page.getByLabel('Import pattern').setInputFiles(path);
    await button(page, 'Discard').click();
    await expect(button(page, 'Export Reef')).toHaveCount(1);
    await page.getByLabel('Import pattern').setInputFiles(path);
    await button(page, 'Save a copy').click();
    await expect(button(page, 'Export Reef')).toHaveCount(2);
    await button(page, 'Delete Reef').last().click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('Pattern deleted.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Pattern name')).toHaveValue('Coral');
    await button(page, 'Use Reef').click();
    await expect(page.getByLabel('Pattern scale')).toHaveValue('3');
    await button(page, 'Apply pattern').click();
    expect((await worldFile(page)).world.sketch.grid).toContain(35);
});

test('explain physics, restore defaults and return to automatic material without changing the artwork', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
    const preset = page.getByLabel('Physical material', { exact: true });
    await expect(preset).toHaveValue('Automatic');
    await preset.selectOption('Wood');
    await expect(page.getByText('Wood lets a vehicle float on water.')).toBeVisible();
    await preset.selectOption('Rubber');
    await page.getByText('Physics', { exact: true }).click();
    const bounce = page.getByRole('slider', { name: 'Collision bounce', exact: true });
    await expect(bounce).toHaveValue('0.8');
    await bounce.scrollIntoViewIfNeeded();
    await picture(page, 'physics');
    expect(await bounce.evaluate((input) => input.clientWidth)).toBeGreaterThanOrEqual(140);
    if (!test.info().project.use.hasTouch) {
        const track = (await bounce.boundingBox())!;
        const y = track.y + track.height / 2;
        await page.mouse.move(track.x + track.width * 0.75, y);
        await page.mouse.down();
        await page.mouse.move(track.x + track.width * 0.25, y, { steps: 6 });
        await page.mouse.up();
        expect(Number(await bounce.inputValue())).toBeLessThan(0.4);
        await button(page, 'Undo').click();
        await expect(bounce).toHaveValue('0.8');
    }
    await bounce.press('Home');
    await expect(bounce).toHaveValue('0');
    await button(page, 'Reset physics').click();
    await expect(bounce).toHaveValue('0.8');
    await bounce.press('End');
    await preset.selectOption('Automatic');
    await expect(bounce).toHaveValue('0');
    await button(page, 'Undo').click();
    await expect(bounce).toHaveValue('1');
    await expect(preset).toHaveValue('Rubber');
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(item).not.toHaveProperty('physics');
    expect(item).not.toHaveProperty('material');
    expect(item.sketch.grid).toEqual(createTrout().grid);
});

test('animate the orange paint, undo a removal and keep effects on the placed creation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await page.getByText('Surface effects', { exact: true }).click();
    const ink = page.getByLabel('Paint to animate', { exact: true });
    await ink.selectOption({ label: 'Orange · Paint' });
    await button(page, 'Lava').click();
    await expect(button(page, 'Lava')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const frozen = await canvas.screenshot();
    await expect.poll(async () => frozen.equals(await canvas.screenshot())).toBe(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const frame = await canvas.screenshot();
    await expect.poll(async () => frame.equals(await canvas.screenshot())).toBe(false);
    await picture(page, 'surface-effects');
    await button(page, 'No effect').click();
    await expect(button(page, 'No effect')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(button(page, 'Lava')).toHaveAttribute('aria-pressed', 'true');
    await ink.selectOption({ label: 'Cream · Paint' });
    await button(page, 'Water').click();
    await ink.selectOption({ label: 'Gold · Paint' });
    await button(page, 'Lights').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.surfaceEffects).toEqual({ 1: 'Water', 2: 'Lights', 3: 'Lava' });
    expect(item.sketch.grid).toEqual(createTrout().grid);
});

test('paint a face and a face pattern, reopen the placed model and recover the edit after reload', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const dialog = page.getByRole('dialog', { name: 'Edit six views' });
    await button(page, 'Face').click();
    await dialog.getByRole('button', { name: 'Colour #56e5b4', exact: true }).click();
    const front = dialog.getByLabel('Front blocks', { exact: true });
    await front.click();
    await button(page, 'Undo edit').click();
    await button(page, 'Redo edit').click();
    await picture(page, 'face-paint');
    await page.getByLabel('Clear face paint').check();
    await front.click();
    await button(page, 'Undo edit').click();
    await button(page, 'Done').click();
    await button(page, 'Paint').click();
    await button(page, 'Pixel patterns').click();
    await page.getByLabel('Paint faces only').check();
    await page.getByRole('combobox', { name: 'View', exact: true }).selectOption('Back');
    await page.getByLabel('Pattern scope').selectOption('One');
    await page.getByLabel('Pattern preset').selectOption('Solid');
    await page.getByLabel('Tile surface').selectOption('Glass');
    await page.getByLabel('Pattern preview').click();
    await expect(page.getByText('1 face changes')).toBeVisible();
    await button(page, 'Apply pattern').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.values(item.sketch.faceInks ?? {}).sort()).toEqual([56, 8]);
    expect(item.sketch.overrides).toEqual({});
    await button(page, 'Close').click();
    await button(page, 'Build tools').click();
    await button(page, 'Edit creation').click();
    await expect(page.getByLabel('Creation workshop')).toBeVisible();
    await expect(button(page, 'Editing')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Creation workshop')).toBeVisible();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    await button(page, 'Face').click();
    await button(page, 'Colours and surfaces').click();
    await expect(button(page, 'Used Paint #56e5b4')).toBeVisible();
});

test('change the finish of orange paint in the live workshop and save independent optical settings', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && /shader|webgl/i.test(message.text())) {
            errors.push(message.text());
        }
    });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await page.getByText('Surface effects', { exact: true }).click();
    const ink = page.getByLabel('Paint to animate', { exact: true });
    await ink.selectOption({ label: 'Orange · Paint' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const slider = (name: string) => page.getByRole('slider', { name, exact: true });
    await expect(slider('Gloss')).toHaveValue('0');
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await workshopFrame(canvas);
    let previous = original;
    for (const name of ['Gloss', 'Reflection', 'Transparency']) {
        await slider(name).press('End');
        await expect(slider(name)).toHaveValue('100');
        await expect(button(page, 'Saved')).toBeVisible();
        await expect.poll(async () => previous.equals(await workshopFrame(canvas))).toBe(false);
        previous = await workshopFrame(canvas);
    }
    expect(errors).toEqual([]);
    await button(page, 'Reset finish').click();
    await expect(slider('Transparency')).toHaveValue('0');
    await expect.poll(async () => original.equals(await workshopFrame(canvas))).toBe(true);
    await button(page, 'Undo').click();
    await expect(slider('Reflection')).toHaveValue('100');
    await slider('Transparency').press('Home');
    await slider('Reflection').press('PageDown');
    await picture(page, 'paint-finish');
    await ink.selectOption({ label: 'Gold · Paint' });
    await expect(slider('Reflection')).toHaveValue('0');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.paintProperties).toEqual({ 3: { transparency: 0, gloss: 100, reflection: 90 } });
});

test('show the same placement silhouette even when paint is invisible', async ({ browser, baseURL }) => {
    async function preview(transparency: string) {
        const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
        try {
            await page.goto('/#studio');
            await button(page, 'Ideas').click();
            await button(page, 'Use starter').click();
            await button(page, 'Make 3D').click();
            await button(page, 'Paint').click();
            await page.getByText('Surface effects', { exact: true }).click();
            await page.getByLabel('Paint to animate', { exact: true }).selectOption({ label: 'Orange · Paint' });
            const slider = page.getByRole('slider', { name: 'Transparency' });
            await slider.press('End');
            if (transparency === '0') {
                await slider.press('Home');
            }
            await expect(slider).toHaveValue(transparency);
            await button(page, 'Place in world').click();
            await expect(button(page, 'Place')).toBeVisible();
            return await page.getByLabel('Fjordfall landscape', { exact: true }).screenshot();
        }
        finally {
            await page.close();
        }
    }
    const visible = await preview('0');
    expect(visible.equals(await preview('100'))).toBe(true);
});

test('save a finish, preview a transfer and reuse it on another paint in one undoable step', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const open = async () => {
        await button(page, 'Paint').click();
        await page.getByText('Surface effects', { exact: true }).click();
    };
    await open();
    const paint = page.getByLabel('Paint to animate', { exact: true });
    await paint.selectOption({ label: 'Orange · Paint' });
    await button(page, 'Lights').click();
    const gloss = page.getByRole('slider', { name: 'Gloss', exact: true });
    await gloss.press('End');
    await button(page, 'My finishes').click({ timeout: 3000 });
    await page.getByLabel('Finish name').fill('Moonlight');
    await button(page, 'Save finish').click();
    const download = page.waitForEvent('download');
    await button(page, 'Export Moonlight').click();
    const path = await (await download).path();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'My finishes').click();
    await button(page, 'Delete Moonlight').click();
    await button(page, 'Confirm delete').click();
    await expect(button(page, 'Export Moonlight')).toHaveCount(0);
    await expect(page.getByText('Finish deleted.', { exact: true })).toBeVisible();
    await page.getByLabel('Import finish').setInputFiles(path);
    await expect(page.getByText('Preview · Moonlight')).toBeVisible();
    await expect(button(page, 'Export Moonlight')).toHaveCount(0);
    await button(page, 'Save a copy').click();
    await expect(button(page, 'Export Moonlight')).toBeVisible();
    await page.reload();
    await open();
    await paint.selectOption({ label: 'Gold · Paint' });
    await button(page, 'My finishes').click();
    await expect(button(page, 'Use Moonlight')).toBeVisible();
    const title = page.getByText('Moonlight', { exact: true });
    const details = page.getByText(/Lights · 0% transparent/);
    const heading = (await title.boundingBox())!;
    expect(heading.y + heading.height).toBeLessThanOrEqual((await details.boundingBox())!.y);
    await picture(page, 'finish-library');
    await button(page, 'Use Moonlight').click();
    await expect(gloss).toHaveValue('100');
    await expect(button(page, 'Lights')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(gloss).toHaveValue('0');
    await expect(button(page, 'No effect')).toHaveAttribute('aria-pressed', 'true');
    await paint.selectOption({ label: 'Orange · Paint' });
    await expect(gloss).toHaveValue('100');
});
