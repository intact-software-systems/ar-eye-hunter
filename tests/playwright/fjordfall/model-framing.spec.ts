import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    readArtworkBounds,
    readArtworkObstruction,
    readClearCanvasArea
} from './model-framing-measurements.ts';
import { button } from './studio-controls.ts';

interface ViewportTarget {
    readonly width: number;
    readonly height: number;
    readonly minimum: number;
}

const targets: readonly ViewportTarget[] = [
    { width: 320, height: 568, minimum: .65 },
    { width: 360, height: 740, minimum: .65 },
    { width: 390, height: 844, minimum: .65 },
    { width: 430, height: 932, minimum: .65 },
    { width: 568, height: 320, minimum: .65 },
    { width: 844, height: 390, minimum: .67 },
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
            await button(page, 'Ideas').click();
            await button(page, 'Use starter').click();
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
                for (const choice of ['Shape', 'Paint', 'Parts', 'Powers', 'Place in world', 'Play in world']) {
                    await expect(button(page, choice)).toBeInViewport({ ratio: 1 });
                }
                await expect(canvas).toBeInViewport({ ratio: 1 });
                await expect(async () => {
                    const { area, cameraBottom } = await canvas.evaluate(readClearCanvasArea);
                    expect(area / (width * height)).toBeGreaterThanOrEqual(minimum);
                    // Reveal pixels under the camera buttons to detect a model extending behind them.
                    const bounds = await readArtworkBounds(
                        await canvas.screenshot({
                            scale: 'css',
                            style: '.camera-trigger { visibility: hidden; }'
                        })
                    );
                    expect(bounds.top).toBeGreaterThan(cameraBottom);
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

test('expanded tools leave the trout clear for gestures on a short phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape', 'Expand tools']) {
        await button(page, name).click();
    }

    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await expect(async () => {
        const bounds = await readArtworkBounds(
            await canvas.screenshot({ scale: 'css', style: '.camera-trigger { visibility: hidden; }' })
        );
        expect(bounds.coverage).toBeGreaterThan(.35);
        expect(bounds.margin).toBeGreaterThan(1);
        const obstruction = await canvas.evaluate(readArtworkObstruction, bounds);
        expect(obstruction).toBeNull();
    }).toPass({ timeout: 5000 });

    for (const name of ['Focus', 'Camera']) {
        const control = button(page, name);
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        await control.click({ trial: true });
        await control.press('Enter');
    }
    await expect(page.getByRole('region', { name: 'Camera controls' })).toBeVisible();
});

test('camera adjustments keep the projected trout visible on a high contrast phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('High contrast');
    for (const name of ['Close', 'Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Camera']) {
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

for (const [width, height] of [[320, 568], [390, 844], [568, 320], [844, 390], [820, 1180], [1366, 768]]) {
    test('keep model categories fixed through tray changes at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        for (
            const choice of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Camera', 'Front', 'Turn left', 'Done']
        ) {
            await button(page, choice).click();
        }

        const categories = ['Shape', 'Paint', 'Parts', 'Powers'];
        const bounds = () => Promise.all(categories.map((name) => button(page, name).boundingBox()));
        const entry = await bounds();
        for (const choice of [...categories, 'Expand tools', 'Shape', 'Shrink tools', 'Hide tools']) {
            await button(page, choice).click();
            if (categories.includes(choice)) {
                await expect(button(page, choice)).toHaveAttribute('aria-expanded', 'true');
            }
            await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Free');
            expect(await bounds(), choice).toEqual(entry);
        }
    });
}
