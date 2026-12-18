import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { button, changePlaySpeed } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

for (const [time, quality] of [['day', 'High'], ['night', 'High'], ['day', 'Ultra']]) {
    test('Archipelago water at ' + time + ' on ' + quality, async ({ page }) => {
        const errors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error' && /shader|webgl/i.test(message.text())) {
                errors.push(message.text());
            }
        });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        await openEditorSettings(page);
        await page.getByLabel('Graphics quality').selectOption(quality);
        for (const name of ['Close', 'Build', 'Landscape']) {
            await button(page, name).click();
        }
        await page.getByLabel('Landscape type').selectOption('Archipelago');
        await button(page, 'Create terrain').click();
        await page.getByRole('combobox', { name: 'Brush' }).selectOption('Lake');
        await page.getByText('Coordinates', { exact: true }).click();
        await page.getByLabel('Terrain X').fill('0');
        await page.getByLabel('Terrain Z').fill('2');
        await page.getByRole('slider', { name: /Radius/ }).fill('6');
        await button(page, 'Apply brush').click();
        if (time === 'night') {
            await page.getByRole('checkbox', { name: 'Night' }).check();
        }
        await button(page, 'Done').click();
        await button(page, 'Enter world').click();
        // Allow the surrounding terrain to stream in before taking the photo.
        await page.evaluate(async () => {
            for (let frame = 0; frame < 16; frame++) {
                await new Promise(requestAnimationFrame);
            }
        });
        await changePlaySpeed(page, '0');
        await button(page, 'Photo mode').click();
        const preview = page.getByLabel('Photo preview');
        const png = await preview.evaluate((node: HTMLCanvasElement) => node.toDataURL());
        await writeFile(test.info().outputPath(time + '.png'), Buffer.from(png.split(',')[1], 'base64'));
        expect(errors).toEqual([]);
        if (time === 'day') {
            expect(await preview.evaluate(readFoamContrast)).toBeGreaterThan(15);
            const coverage = await preview.evaluate(readCrestCoverage);
            if (quality === 'High') {
                expect(coverage).toBeLessThan(.01);
                return;
            }
            expect(coverage).toBeGreaterThan(.01);
            await button(page, 'Back to freeze').click();
            await button(page, 'Resume').click();
            await page.evaluate(async () => {
                for (let frame = 0; frame < 12; frame++) {
                    await new Promise(requestAnimationFrame);
                }
            });
            await changePlaySpeed(page, '0');
            await button(page, 'Photo mode').click();
            expect(await preview.evaluate(readCrestCoverage)).toBe(coverage);
        }
        else {
            expect(await preview.evaluate(readAuroraCoverage)).toBeGreaterThan(.02);
        }
    });
}

function readCrestCoverage(node: HTMLCanvasElement) {
    const { width, height } = node;
    // Look for narrow bright crests with darker water on both sides, away from the banks.
    const water = node.getContext('2d')!.getImageData(
        Math.floor(width * .3),
        Math.floor(height * .57),
        Math.floor(width * .4),
        Math.floor(height * .26)
    );
    const offset = Math.round(height * .012);
    let crests = 0;
    for (let row = 0; row < water.height; row++) {
        for (let x = offset; x < water.width - offset; x++) {
            const green = (row * water.width + x) * 4 + 1;
            const sides = Math.max(water.data[green - offset * 4], water.data[green + offset * 4]);
            if (water.data[green] - sides >= 5) {
                crests++;
            }
        }
    }
    return crests / ((water.width - offset * 2) * water.height);
}

function readFoamContrast(node: HTMLCanvasElement) {
    const { width, height } = node;
    // The near bank crosses the left of the frame. Compare its pale rim to the surrounding water.
    const pixels = node.getContext('2d')!.getImageData(
        Math.floor(width * .1),
        Math.floor(height * .82),
        Math.floor(width * .35),
        Math.floor(height * .1)
    ).data;
    const cyan: number[] = [];
    for (let i = 0; i < pixels.length; i += 4) {
        cyan.push(Math.min(pixels[i + 1], pixels[i + 2]));
    }
    cyan.sort((a, b) => a - b);
    return cyan[Math.floor(cyan.length * .98)] - cyan[Math.floor(cyan.length / 2)];
}

function readAuroraCoverage(node: HTMLCanvasElement) {
    const { width, height } = node;
    // The far half of the lake faces the northern sky. Exclude the pale edges and stars.
    const pixels = node.getContext('2d')!.getImageData(
        Math.floor(width * .34),
        Math.floor(height * .4),
        Math.floor(width * .32),
        Math.floor(height * .1)
    ).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 40 && pixels[i + 1] > 75 && pixels[i + 2] > 63) {
            count++;
        }
    }
    return count * 4 / pixels.length;
}
