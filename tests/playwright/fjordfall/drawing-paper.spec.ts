import { expect, test } from '@playwright/test';

import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';

test('a solid fill stays uniform up to a contrasting pencil mark', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 600 });
    await drawSquare(page);
    await button(page, 'Pencil').click();
    await button(page, 'Colour #fff0d6').click();
    const paper = page.getByLabel('Drawing canvas');
    const bounds = (await paper.boundingBox())!;
    const halfCell = Math.min(bounds.width, bounds.height) / 128;
    await paper.click({ position: { x: bounds.width / 2 + halfCell, y: bounds.height / 2 + halfCell } });

    const mismatches = await paper.evaluate((canvas: HTMLCanvasElement) => {
        const step = Math.min(canvas.width, canvas.height) / 64;
        const left = Math.round(canvas.width / 2);
        const top = Math.round(canvas.height / 2);
        const right = Math.round(canvas.width / 2 + step);
        const bottom = Math.round(canvas.height / 2 + step);
        const radius = Math.floor(8 * step);
        const pixels = canvas.getContext('2d')!.getImageData(left - radius, top - radius, radius * 2, radius * 2);
        let errors = 0;
        for (let y = 0; y < pixels.height; y++) {
            for (let x = 0; x < pixels.width; x++) {
                const mark = x >= radius && x < radius + right - left && y >= radius && y < radius + bottom - top;
                const offset = 4 * (y * pixels.width + x);
                const [red, green, blue, alpha] = pixels.data.subarray(offset, offset + 4);
                if (alpha !== 255 || (red << 16 | green << 8 | blue) !== (mark ? 0xfff0d6 : 0xab74ce)) {
                    errors++;
                }
            }
        }
        return errors;
    });
    expect(mismatches).toBe(0);
});

test('Tab reaches the paper and keyboard strokes share Undo and Make 3D', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Hide drawing tools').press('Tab');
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
    await button(page, 'More tools').click();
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
    await button(page, 'More tools').click();
    const paper = page.getByLabel('Drawing canvas');
    const { x, y, width, height } = (await paper.boundingBox())!;
    await paper.dispatchEvent('wheel', { deltaY: -1000, clientX: x + width / 2, clientY: y + height / 2 });
    await button(page, 'Hide drawing tools').press('Tab');
    await expect(paper).toBeFocused();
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
    await paper.press('ArrowRight');
    await page.keyboard.press('Space');
    const { world } = await worldFile(page);
    expect(world.sketch.grid.flatMap((ink, cell) => ink ? [cell] : [])).toEqual([32, 33]);
});

for (const width of [320, 390]) {
    test('keep dark and pale marks visible across paper changes at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await page.goto('/');
        await button(page, 'Start drawing').click();
        await button(page, 'Draw mine').click();
        const paper = page.getByLabel('Drawing canvas');
        const bounds = (await paper.boundingBox())!;
        const step = Math.min(bounds.width, bounds.height) / 64;
        for (const [colour, column] of [['#202737', 20], ['#fff0d6', 44]] as const) {
            await button(page, 'Colour ' + colour).click();
            await paper.click({
                position: { x: bounds.width / 2 + (column - 31.5) * step, y: bounds.height / 2 + 4.5 * step }
            });
        }
        const swatch = button(page, 'Paper contrast');
        for (const light of [false, true]) {
            if (light) {
                await swatch.click({ timeout: 1800 });
            }
            const edge = await paper.evaluate((canvas: HTMLCanvasElement, pale) => {
                const step = Math.min(canvas.width, canvas.height) / 64;
                const x = canvas.width / 2 + (pale ? 12 : -12) * step;
                const y = canvas.height / 2 + 4.5 * step;
                const pen = canvas.getContext('2d')!;
                const sample = pen.getImageData(Math.floor(x) - 2, y, 3, 1).data;
                return [sample[0], sample[4], sample[8]];
            }, light);
            if (light) {
                expect.soft(Math.min(...edge)).toBeLessThan(155);
            }
            else {
                expect.soft(Math.max(...edge)).toBeGreaterThan(105);
            }
        }
        await button(page, 'More tools').click();
        await button(page, 'Drawing options').click();
        await expect(page.getByLabel('Light paper')).toBeChecked();
        await button(page, 'Done').click();
        await swatch.click();
        await button(page, 'Undo').click();
        const { world } = await worldFile(page);
        expect(world.sketch.grid.filter(Boolean)).toEqual([14]);
    });
}

test('a second tap on paper contrast leaves a held stroke intact', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    const paper = page.getByLabel('Drawing canvas');
    const swatch = button(page, 'Paper contrast');
    const bounds = (await paper.boundingBox())!;
    const step = Math.min(bounds.width, bounds.height) / 64;
    const x = bounds.x + bounds.width / 2 + step / 2;
    const y = bounds.y + bounds.height / 2 + step / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3 * step, y);
    if (hasTouch) {
        await swatch.tap();
    }
    else {
        await swatch.press('Enter');
    }
    await page.mouse.move(x + 6 * step, y);
    await page.mouse.up();
    await expect.soft(swatch).toHaveAttribute('aria-pressed', 'false', { timeout: 1000 });
    await swatch.click();
    await expect(swatch).toHaveAttribute('aria-pressed', 'true');
    const { world } = await worldFile(page);
    expect(world.sketch.grid.flatMap((ink, cell) => ink ? [cell] : [])).toEqual([
        2080,
        2081,
        2082,
        2083,
        2084,
        2085,
        2086
    ]);
});
