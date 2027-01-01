import { expect, test } from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';

test('shape a drawing one tap at a time and keep the chosen relief offline', async ({ page, context, hasTouch }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Draw in 3D']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Draw in 3D' });
    const canvas = dialog.getByLabel('3D drawing canvas');
    const action = (name: string) => dialog.getByRole('button', { name, exact: true });
    for (const [width, height] of [[320, 568], [568, 320], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Smooth', 'Round', 'Sharpen', 'Symmetry']) {
            const control = action(name);
            await expect(control).toBeInViewport({ ratio: .99, timeout: 2500 });
            expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
            expect(await control.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
        }
        await picture(page, 'magic-' + width);
    }
    await action('Symmetry').click();
    await expect(dialog.getByRole('status')).toContainText(/already/i);
    await expect(action('Undo')).toBeDisabled();
    await action('Smooth').press('Enter');
    await expect(action('Apply')).toBeEnabled();
    await action('Turn').click();
    await expect(dialog.getByRole('status')).toContainText('Drag to turn');
    await action('Pull').click();
    await expect(dialog.getByRole('status')).toContainText('Pull on paint');
    await action('Cancel').click();
    await button(page, 'Draw in 3D').click();
    await expect(action('Apply')).toBeDisabled();

    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    const comparison = { style: '.spatial-paper { background: #19344e !important; }' };
    const original = await canvas.screenshot(comparison);
    for (const name of ['Sharpen', 'Round']) {
        if (hasTouch) {
            await action(name).tap();
        }
        else {
            await action(name).click();
        }
        await expect(action('Apply')).toBeEnabled();
        expect(original.equals(await canvas.screenshot(comparison))).toBe(false);
        await action('Undo').click();
        await expect(action('Apply')).toBeDisabled();
    }
    await action('Redo').click();
    await action('Apply').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const { sketch } = world.objects[0];
    const volume = computeVolume(sketch);
    const width = volume.maxX - volume.minX + 1;
    const height = volume.maxRow - volume.minRow + 1;
    expect(sketch.depth).toBe(6);
    expect(volume.count).toBe(width * height * 4 + (width - 2) * (height - 2) * 2);
});
