import { expect, test } from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { waitForProjectionBitmap } from './rendering-checks.ts';
import { button, drawSquare, picture, worldFile } from './studio-controls.ts';

test('pull one cheek and taper the crown from the side and top', async ({ page, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    const source = (await worldFile(page)).world.sketch;
    const before = computeVolume(source);
    for (const name of ['Close', 'Make 3D', 'Shape', 'Edit details', 'Edit six views']) {
        await button(page, name).click();
    }
    const editor = page.getByRole('dialog', { name: 'Edit six views' });
    const count = editor.getByText(/^\d+ blocks$/);
    let blocks = before.count;
    for (const [side, action] of [['Right', 'Pull'], ['Top', 'Taper']]) {
        await button(page, 'Expand ' + side).click();
        const tool = editor.getByRole('button', { name: action, exact: true });
        await expect(tool).toBeInViewport({ ratio: 1, timeout: 2500 });
        await tool.click();
        const surface = editor.getByLabel(side + ' blocks');
        await waitForProjectionBitmap(surface);
        const pixels = () => surface.evaluate((node: HTMLCanvasElement) => node.toDataURL());
        const flat = await pixels();
        if (hasTouch) {
            await surface.tap();
        }
        else {
            await surface.click();
        }
        await expect(count).not.toHaveText(blocks + ' blocks');
        await page.mouse.move(0, 0);
        expect.soft(flat === await pixels(), action).toBe(false);
        const changed = parseInt(await count.innerText(), 10);
        expect(action === 'Pull' ? changed > blocks : changed < blocks).toBe(true);
        await picture(page, 'shape-' + action);
        await button(page, 'Undo edit').click();
        await expect(count).toHaveText(blocks + ' blocks');
        expect.soft(flat === await pixels(), action + ' undo').toBe(true);
        await button(page, 'Redo edit').click();
        await expect(count).toHaveText(changed + ' blocks');
        await button(page, 'All views').click();
        blocks = changed;
    }
    await button(page, 'Done').click();
    expect((await worldFile(page)).world.sketch).toEqual(source);
    await button(page, 'Close').click();
    for (const name of ['Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const after = computeVolume(world.objects[0].sketch);
    expect(after.count).toBe(blocks);
    expect(after.minX).toBe(before.minX - 2);
    expect(after.maxX).toBe(before.maxX);
    expect(after.maxRow).toBe(before.maxRow);
});
