import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';

async function checkChoices(page: Page) {
    const preview = page.getByLabel('Polish preview');
    await expect(preview).toBeInViewport({ ratio: 1 });
    for (const option of await preview.getByRole('button').all()) {
        await expect(option).toBeInViewport({ ratio: 1 });
        expect(await option.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
}

test('compare a fitted cube, cancel and place it after undo on narrow paper', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const label of ['Make 3D', 'Shape', 'Change shape']) {
        await button(page, label).click();
    }
    await expect(button(page, 'Cube')).toBeVisible({ timeout: 3000 });
    await checkChoices(page);
    await button(page, 'Cube').click();
    await expect(page.getByText(/Fits 20.*16/)).toBeVisible();
    await picture(page, 'cube');
    for (
        const label of [
            'My original',
            'Cancel preview',
            'Change shape',
            'Cube',
            'Use shape',
            'Undo',
            'Redo'
        ]
    ) {
        await button(page, label).click();
    }
    expect((await worldFile(page)).world.sketch.grid.filter(Boolean)).toHaveLength(400);
    await button(page, 'Close').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(computeVolume(world.objects[0].sketch)).toMatchObject({ count: 4096, minX: 24, maxX: 39, maxZ: 15 });
});

test.describe('touch shapes', () => {
    test.use({ hasTouch: true });
    test('turn a disk into a ball or cylinder in short landscape @chromium-touch', async ({ page }) => {
        await page.setViewportSize({ width: 568, height: 320 });
        await page.goto('/');
        for (const label of ['Start drawing', 'Draw mine', 'More tools', 'Ellipse']) {
            await button(page, label).tap();
        }
        const canvas = page.getByLabel('Drawing canvas');
        const box = (await canvas.boundingBox())!;
        const radius = Math.min(box.width, box.height) * 9.5 / 64;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x - radius, y - radius);
        await page.mouse.down();
        await page.mouse.move(x + radius, y + radius);
        await page.mouse.up();
        await expect(button(page, 'Undo')).toBeEnabled();
        for (const label of ['Make 3D', 'More shapes', 'Change shape']) {
            await button(page, label).tap();
        }
        await expect(button(page, 'Ball')).toBeVisible({ timeout: 3000 });
        for (const [width, height] of [[1366, 768], [820, 1180], [320, 568], [480, 320], [568, 320]]) {
            await page.setViewportSize({ width, height });
            await checkChoices(page);
        }
        for (const label of ['Cylinder', 'Camera', 'Side', 'Done', 'Ball']) {
            await button(page, label).tap();
        }
        await expect(button(page, 'Ball')).toHaveAttribute('aria-pressed', 'true');
        await picture(page, 'ball');
        for (const label of ['Use shape', 'Place in world', 'Place']) {
            await button(page, label).tap();
        }
        const { world } = await worldFile(page);
        expect(world.objects[0].surface).toBe('Smooth');
        expect(computeVolume(world.objects[0].sketch)).toMatchObject({ minX: 24, maxX: 39, minZ: 0, maxZ: 15 });
    });
});
