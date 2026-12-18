import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('Tab reaches the paper and keyboard strokes share Undo and Make 3D', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await button(page, 'Drawing options').press('Shift+Tab');
    const paper = page.getByLabel('Drawing canvas');
    await expect(paper).toBeFocused({ timeout: 2000 });
    await expect(page.getByText(/Arrows to move/)).toBeVisible();
    await picture(page, 'keyboard-cursor');
    for (const key of ['Space', 'ArrowRight', 'Enter', 'ArrowDown', 'Space', 'Control+z']) {
        await page.keyboard.press(key);
    }
    await button(page, 'Make 3D').press('Enter');
    await expect(button(page, 'Place in world')).toBeVisible();
    const { world } = await worldFile(page);
    const marks = world.sketch.grid.flatMap((ink, cell) => ink ? [cell] : []);
    expect(marks).toEqual([32 * 64 + 32, 32 * 64 + 33]);
});

test('light paper makes dark ink visible without painting the background', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #12151c').click();
    const paper = page.getByLabel('Drawing canvas');
    await paper.click();
    await button(page, 'Drawing options').click();
    await page.getByLabel('Light paper').check({ timeout: 2000 });
    await button(page, 'Done').click();
    await expect.poll(() =>
        paper.evaluate((node: HTMLCanvasElement) =>
            node.getContext('2d')!.getImageData(node.width / 2 + 18, node.height / 2, 1, 1).data[0]
        )
    ).toBeGreaterThan(150);
    const { world } = await worldFile(page);
    const marks = world.sketch.grid.filter(Boolean);
    expect(marks).toHaveLength(1);
    expect(world.sketch.palette[marks[0] - 1].colour).toBe('#12151c');
});

test('follow the keyboard cursor to the edge on zoomed paper and keep its position across ink changes', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    const paper = page.getByLabel('Drawing canvas');
    const { x, y, width, height } = (await paper.boundingBox())!;
    await paper.dispatchEvent('wheel', { deltaY: -1000, clientX: x + width / 2, clientY: y + height / 2 });
    await button(page, 'Drawing options').press('Shift+Tab');
    await picture(page, 'zoom-start');
    for (let row = 0; row < 32; row++) {
        await page.keyboard.press('ArrowUp');
    }
    await picture(page, 'zoom-edge');
    await expect(page.getByText(/Arrows to move/)).toBeHidden();
    expect.soft(
        await paper.evaluate((canvas: HTMLCanvasElement) => {
            const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
            for (let index = 0; index < pixels.length; index += 4) {
                if (pixels[index] > 220 && pixels[index + 1] > 170 && pixels[index + 2] < 120) {
                    return true;
                }
            }
            return false;
        })
    ).toBe(true);
    await page.keyboard.press('Space');
    await button(page, 'Colour #12151c').press('Enter');
    await button(page, 'Drawing options').press('Shift+Tab');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    const { world } = await worldFile(page);
    expect(world.sketch.grid.flatMap((ink, cell) => ink ? [cell] : [])).toEqual([32, 33]);
});
