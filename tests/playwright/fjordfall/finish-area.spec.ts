import { expect, test } from '@playwright/test';

import { composeDrawing, drawingLayer } from '../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    picture,
    worldFile,
    worldName
} from './studio-controls.ts';

test('sample a face, gloss its block and undo a whole layer in one step', async ({ page }, info) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'More tools',
            'Layers',
            'Duplicate layer',
            'Done',
            'Make 3D',
            'Shape',
            'Edit details',
            'Edit six views',
            'Expand Front',
            'Finish'
        ]
    ) {
        await button(page, name).click();
    }
    const front = page.getByLabel('Front blocks', { exact: true });
    const finish = page.getByRole('dialog', { name: 'Face finish' });
    const status = finish.getByRole('status');
    const gloss = finish.getByRole('slider', { name: 'Gloss' });
    // The first filled cell is the upper right corner of the fin, (36,24) on the drawing.
    await front.press('Enter');
    await expect(button(page, 'One face')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Lights').click();
    await button(page, 'One block').press('Space');
    await expect(status).toContainText('One block · 3 faces');
    await expect(finish).toContainText('Mixed');
    await gloss.press('End');
    await button(page, 'Connected colour').click();
    await expect(status).toContainText(/Connected colour · [1-9]\d+ faces/);
    await expect(gloss).toHaveAttribute('aria-valuetext', /Mixed/);
    await gloss.press('End');
    await expect(gloss).toHaveAttribute('aria-valuetext', '100%');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await front.press('Enter');
    if (info.project.use.hasTouch) {
        await button(page, 'Drawing layer').tap();
    }
    else {
        await button(page, 'Drawing layer').click();
    }
    await expect(status).toContainText(/Layer 2 · \d+ faces/);
    await picture(page, 'finish-layer');
    await button(page, 'Lava').click();
    await expect(button(page, 'Lava')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const name of ['Shape', 'Edit details', 'Edit six views', 'Expand Front', 'Finish']) {
        await button(page, name).click();
    }
    if (info.project.name === 'desktop') {
        const pen = await page.context().newCDPSession(page);
        const { x, y, width, height } = (await front.boundingBox())!;
        const step = Math.min(width / 46, height / 18);
        for (const type of ['mousePressed', 'mouseReleased'] as const) {
            await pen.send('Input.dispatchMouseEvent', {
                type,
                pointerType: 'pen',
                button: 'left',
                buttons: type === 'mousePressed' ? 1 : 0,
                x: x + width / 2 - 5.5 * step,
                y: y + height / 2 - 7.5 * step
            });
        }
        await pen.detach();
    }
    else {
        await front.press('Enter');
    }
    await expect(button(page, 'Lights')).toHaveAttribute('aria-pressed', 'true');
    await expect(gloss).toHaveValue('100');
    await button(page, 'One block').click();
    await picture(page, 'finish-block');
    for (const name of ['Back to views', 'Done', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    const properties = { gloss: 100, reflection: 0, transparency: 0 };
    expect(item.sketch.faceFinishes).toEqual({
        9433: { effect: 'None', properties },
        9434: { effect: 'None', properties },
        9436: { effect: 'Lights', properties }
    });
    expect(item.sketch.faceInks).toBeUndefined();
});

test('recover from an oversized layer while scrolled to Reflection', async ({ page }, info) => {
    const layer = drawingLayer('reef', 1);
    const grid = layer.grid.map((_, i) => i < 1400 ? (i + Math.floor(i / 64)) % 2 : 0);
    const sketch = composeDrawing([{ ...layer, grid, depth: 10 }]);
    const world = { ...createWorld('reef'), name: 'Coral reef', sketch };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'reef.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(world))
    });
    await expect(worldName(page)).toHaveText('Coral reef');
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Edit six views', 'Expand Front', 'Finish']) {
        await button(page, name).click();
    }
    if (info.project.name === 'phone') {
        await page.setViewportSize({ width: 320, height: 568 });
    }
    if (info.project.name === 'tablet') {
        await page.setViewportSize({ width: 568, height: 320 });
    }
    const front = page.getByLabel('Front blocks', { exact: true });
    await front.press('Enter');
    await button(page, 'Drawing layer').click();
    const finish = page.getByRole('dialog', { name: 'Face finish' });
    const reflection = finish.getByRole('slider', { name: 'Reflection' });
    await reflection.scrollIntoViewIfNeeded();
    await reflection.press('End');
    const alert = finish.getByRole('alert');
    await expect(alert).toContainText('4 MiB');
    await picture(page, 'finish-refusal');
    await expect(alert).toBeInViewport({ ratio: 1 });
    const header = (await finish.getByRole('status').boundingBox())!;
    expect((await alert.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);
    await expect(reflection).toHaveValue('0');
    await button(page, 'Back to views').click();
    await expect(button(page, 'Undo edit')).toBeDisabled();

    await front.press('Enter');
    await button(page, 'One block').click();
    await reflection.press('End');
    await expect(reflection).toHaveValue('100');
    await expect(finish.getByRole('status')).toContainText('Custom finish');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await expect(button(page, 'Undo edit')).toBeDisabled();
});
