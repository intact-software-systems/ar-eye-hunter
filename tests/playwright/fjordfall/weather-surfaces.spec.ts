import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { createTerrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, changePlaySpeed } from './studio-controls.ts';
import { chooseWorldFile, openEditorSettings } from './worlds-controls.ts';

interface SurfacePhoto {
    readonly matchingFraction: number;
    readonly eyes: number;
    readonly png: string;
}

test.use({ reducedMotion: 'reduce' });

test('walking backwards leaves a trail on fresh snow on Low', async ({ page }) => {
    await openWeather(page, 'Snow', 'Snowlands');
    await button(page, 'Build').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await page.keyboard.down('s');
    await page.waitForTimeout(1300);
    await page.keyboard.up('s');

    const prints = await photograph(page, 'tracks');
    expect(prints.matchingFraction, 'Darker blue impressions down the centre of the snowfield').toBeGreaterThan(.005);
});

test('rain leaves blue puddles on grass on Low', async ({ page }) => {
    await openWeather(page, 'Rain', 'Grasslands');
    await button(page, 'Build').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await page.waitForTimeout(3000);

    const wet = await photograph(page, 'puddles');
    expect(wet.matchingFraction, 'Visible pools below the horizon, beyond the narrow rain streaks').toBeGreaterThan(
        .02
    );
});

for (const weather of ['Snow', 'Rain'] as const) {
    test(weather + ' collects on a dark companion without covering its face', async ({ page }) => {
        await openWeather(page, weather, 'Blank world');
        await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
        for (const label of ['Make 3D', 'Bring to life', 'Make a friend', 'Here · Weather']) {
            await button(page, label).click();
        }
        await expect(button(page, 'My companion')).toBeVisible();
        await page.waitForTimeout(1500);
        const cap = await photograph(page, 'companion');
        expect(cap.eyes, 'Gold eyes remain visible').toBeGreaterThan(200);
        expect(cap.matchingFraction, 'Pale highlights across the top of the charcoal drawing').toBeGreaterThan(.01);
    });
}

async function openWeather(
    page: Page,
    weather: 'Snow' | 'Rain',
    landscape: 'Snowlands' | 'Grasslands' | 'Blank world'
) {
    const world = createWorld('weather');
    const grid = Array<number>(4096).fill(0);
    for (let row = 29; row < 35; row++) {
        grid.fill(15, row * 64 + 29, row * 64 + 36);
    }
    grid[32 * 64 + 30] = 2;
    grid[32 * 64 + 34] = 2;
    const fixture = {
        ...world,
        name: 'Weather',
        terrain: { ...createTerrain(landscape, 256, 7), weather },
        sketch: { ...world.sketch, grid, depth: 2 }
    };
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Back').click();
    await (await chooseWorldFile(page)).setFiles({
        name: 'weather.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(fixture))
    });
    await expect(button(page, 'Worlds').getByText('Weather', { exact: true })).toBeAttached();
}

async function photograph(page: Page, subject: 'tracks' | 'puddles' | 'companion') {
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    const photo = await page.getByLabel('Photo preview').evaluate(
        (canvas: HTMLCanvasElement, subject): SurfacePhoto => {
            const { width, height } = canvas;
            // The camera's vertical field of view is fixed across landscape and portrait.
            const span = height * (subject === 'puddles' ? .44 : .24);
            const pixels = canvas.getContext('2d')!.getImageData(
                (width - span) / 2,
                height * (subject === 'companion' ? .55 : .5),
                span,
                height * (subject === 'companion' ? .2 : .47)
            ).data;
            let matches = 0;
            let eyes = 0;
            for (let index = 0; index < pixels.length; index += 4) {
                const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2];
                if (subject === 'tracks' && red < 180 && blue > red + 15) {
                    matches++;
                }
                if (subject === 'puddles' && blue > green && blue > red + 15) {
                    matches++;
                }
                if (subject === 'companion' && blue > 180 && green > 150 && index < pixels.length / 4) {
                    matches++;
                }
                if (red > 170 && green > 90 && blue < 90) {
                    eyes++;
                }
            }
            return { matchingFraction: matches * 4 / pixels.length, eyes, png: canvas.toDataURL() };
        },
        subject
    );
    await writeFile(test.info().outputPath(subject + '.png'), Buffer.from(photo.png.split(',')[1], 'base64'));
    return photo;
}
