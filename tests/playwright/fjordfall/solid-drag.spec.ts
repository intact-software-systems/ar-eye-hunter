import { expect, test } from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { button, drawSquare, worldFile } from './studio-controls.ts';

test('overshooting keeps a full-size solid until the pointer returns or releases', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await drawSquare(page);
    for (const label of ['Make 3D', 'Pencil', 'Pull']) {
        await button(page, label).click();
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const status = page.getByRole('complementary', { name: 'Draw in 3D' }).getByRole('status');
    for (let i = 0; i < 4; i++) {
        await canvas.press('-');
    }
    for (const shape of ['Ball', 'Cylinder', 'Cube']) {
        await page.getByLabel('Pull shape').selectOption(shape);
        const box = (await canvas.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const size = Math.min(box.width, box.height);
        await page.mouse.move(x, y);
        await page.mouse.down();
        const before = await canvas.screenshot();
        await page.mouse.move(x + .37 * size, y, { steps: 10 });
        await expect(status).toContainText(/16/, { timeout: 2000 });
        const full = await canvas.screenshot();
        expect(full.equals(before)).toBe(false);
        await page.mouse.move(x + .16 * size, y);
        await expect(status).not.toContainText(/16/);
        const smaller = await canvas.screenshot();
        expect(smaller.equals(full)).toBe(false);
        expect(smaller.equals(before)).toBe(false);
        await page.mouse.move(x + .37 * size, y);
        await page.mouse.up();
        const undo = button(page, 'Undo');
        await expect(undo).toBeEnabled();
        if (shape !== 'Cube') {
            await undo.click();
            await expect(undo).toBeDisabled();
        }
    }
    for (const label of ['Done', 'Place in world', 'Place']) {
        await button(page, label).click();
    }
    const { world } = await worldFile(page);
    const volume = computeVolume(world.objects[0].sketch);
    expect(volume.maxX - volume.minX + 1).toBe(20 + 16);
});
