import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('cancelling a finish keeps Fill selected for painting the trout', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await picture(page, 'paint-tray');
    await expect(button(page, 'Try finishes')).toBeInViewport({ ratio: 1 });

    const fill = button(page, 'Fill');
    await expect(fill).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/Drag to paint the surface/)).toBeVisible({ timeout: 1500 });
    await expect(page.getByText(/Drag the background to turn/)).toBeInViewport({ ratio: 1 });
    await button(page, 'Colour #ab74ce').click();
    await fill.click();
    await expect(fill).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'fill');
    await button(page, 'Try finishes').click();
    await button(page, 'Wild').click();
    await button(page, 'Cancel').click();
    await expect(fill).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();

    const model = page.getByLabel('Creation workshop', { exact: true });
    // Face the painted side so the centre hits the gold flank at any aspect ratio.
    await button(page, 'Painted side').click();
    await model.click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await picture(page, 'filled');
    await button(page, 'Undo').click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    for (const name of ['Redo', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { grid, overrides, palette, depth } = (await worldFile(page)).world.objects[0].sketch;
    // The trout's connected gold flank covers 126 cells, excluding isolated gold spots.
    const painted = Object.entries(overrides);
    expect(painted).toHaveLength(126);
    for (const [block, ink] of painted) {
        const pixel = Number(block) - (depth - 1) * grid.length;
        expect(palette[grid[pixel] - 1]?.colour).toBe('#ffad3c');
        expect(palette[ink - 1]?.colour).toBe('#ab74ce');
    }
});
