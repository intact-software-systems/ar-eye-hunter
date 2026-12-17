import {
    expect,
    test,
    type Page
} from '@playwright/test';
import sharp from 'sharp';

import { button } from './studio-controls.ts';

interface ViewportTarget {
    readonly width: number;
    readonly height: number;
    readonly minimum: number;
}

interface ArtworkBounds {
    readonly margin: number;
    readonly coverage: number;
}

const targets: readonly ViewportTarget[] = [
    { width: 320, height: 568, minimum: .65 },
    { width: 360, height: 740, minimum: .65 },
    { width: 390, height: 844, minimum: .65 },
    { width: 430, height: 932, minimum: .65 },
    { width: 844, height: 390, minimum: .75 },
    { width: 820, height: 1180, minimum: .75 },
    { width: 1366, height: 768, minimum: .8 }
];

const scribble = [[30, 31], [32, 33], [31, 30], [33, 32]];
const wings = [
    [32, 26],
    [3, 20],
    [8, 26],
    [23, 32],
    [30, 32],
    [32, 40],
    [34, 32],
    [41, 32],
    [55, 26],
    [60, 20],
    [32, 26]
];

for (const [name, path] of Object.entries({ trout: [], scribble, wings })) {
    test('frame the entire ' + name + ' with the workshop controls visible', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        if (path.length) {
            await drawStroke(page, path);
        }
        else {
            await button(page, 'Try the trout').click();
        }
        await button(page, 'Make 3D').click();
        if (name === 'wings') {
            for (const [width, height] of [[320, 568], [390, 844]]) {
                await page.setViewportSize({ width, height });
                for (const label of ['Region', 'Fill colour']) {
                    const selector = page.getByLabel(label, { exact: true });
                    await selector.scrollIntoViewIfNeeded();
                    const bounds = (await selector.boundingBox())!;
                    expect.soft(Math.min(bounds.width, bounds.height), label + ' at ' + width).toBeGreaterThanOrEqual(
                        44
                    );
                }
            }
            await button(page, 'Cancel preview').click();
        }
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        await expect(canvas).toBeVisible();
        for (const { width, height, minimum } of targets) {
            await test.step(width + ' × ' + height, async () => {
                await page.setViewportSize({ width, height });
                for (const choice of ['Shape', 'Paint', 'Parts', 'Life', 'Place in world', 'Bring to life']) {
                    await expect(button(page, choice)).toBeInViewport({ ratio: 1 });
                }
                await expect(canvas).toBeInViewport({ ratio: 1 });
                const area = await canvas.evaluate(readClearCanvasArea);
                expect(area / (width * height)).toBeGreaterThanOrEqual(minimum);
                await expect(async () => {
                    const bounds = await readArtworkBounds(await canvas.screenshot({ scale: 'css' }));
                    expect(bounds.margin).toBeGreaterThan(1);
                    expect(bounds.coverage).toBeGreaterThan(.5);
                }).toPass({ timeout: 5000 });
            });
        }
    });
}

async function drawStroke(page: Page, path: number[][]) {
    await button(page, 'Colour #cc4144').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    for (const [index, [x, y]] of path.entries()) {
        await page.mouse.move(box.x + box.width / 2 + (x - 31.5) * cell, box.y + box.height / 2 + (y - 31.5) * cell);
        if (index === 0) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
}

function readClearCanvasArea(canvas: Element) {
    const box = canvas.getBoundingClientRect();
    for (const control of Array.from(document.querySelectorAll('button,input,select,summary'))) {
        const rect = control.getBoundingClientRect();
        if (!rect.width || !rect.height || getComputedStyle(control).visibility === 'hidden') {
            continue;
        }
        const name = control.getAttribute('aria-label') ?? control.textContent;
        if (rect.width < 44 || rect.height < 44) {
            throw new Error('Small touch target ' + name + ' ' + rect.width + ' × ' + rect.height);
        }
        if (!control.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) {
            throw new Error('Obstructed control ' + name);
        }
        if (rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top) {
            throw new Error('Control overlaps artwork space ' + name);
        }
    }
    return box.width * box.height;
}

async function readArtworkBounds(bytes: Buffer): Promise<ArtworkBounds> {
    const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    let left = width, top = height, right = -1, bottom = -1;
    // The marks are red or orange with a near-black trout outline against the blue sky and grid.
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const offset = (y * width + x) * 3;
            const red = data[offset], green = data[offset + 1], blue = data[offset + 2];
            if (red > green + 28 && red > blue + 28 || red < 27 && green < 27 && blue < 36) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }
    }
    return {
        margin: Math.min(left, top, width - right - 1, height - bottom - 1),
        coverage: Math.max((right - left + 1) / width, (bottom - top + 1) / height)
    };
}

test('camera adjustments keep the projected trout visible on a high contrast phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('High contrast');
    for (const name of ['Close', 'Start drawing', 'Try the trout', 'Make 3D', 'Camera']) {
        await button(page, name).click();
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const controls = page.getByRole('region', { name: 'Camera controls' });
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(viewport);
        await expect(controls).toBeInViewport({ ratio: 1 });
        const menu = (await controls.boundingBox())!;
        const box = (await canvas.boundingBox())!;
        expect(menu.y >= box.y + box.height || menu.x >= box.x + box.width).toBe(true);
        for (const adjustment of ['Front', 'Turn left', 'Zoom out', 'Pan left']) {
            await button(page, adjustment).press('Enter');
            await expect(async () => {
                const bounds = await readArtworkBounds(await canvas.screenshot({ scale: 'css' }));
                expect(bounds.margin).toBeGreaterThan(1);
                expect(bounds.coverage).toBeGreaterThan(.35);
            }).toPass({ timeout: 5000 });
        }
    }
});
