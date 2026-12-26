import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { createTerrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    button,
    changePlaySpeed,
    worldName
} from './studio-controls.ts';
import { chooseWorldFile, openEditorSettings } from './worlds-controls.ts';

test.use({ reducedMotion: 'reduce' });

const starHint = 'Choose Night or a day cycle to see falling stars.';

test('dense fog catches the lantern outside the glass', async ({ page }) => {
    const clear = await photographLantern(page, 0);
    const foggy = await photographLantern(page, 80);
    expect(foggy, 'Amber light spreads through the surrounding fog').toBeGreaterThan(clear + .15);
});

test('daytime Showers clear to a rainbow even with reduced motion on Low', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    for (const name of ['Close', 'Choose world', 'Design your world']) {
        await button(page, name).click();
    }
    await page.getByLabel('Landscape type').selectOption('Blank world');
    await page.getByLabel('Weather').selectOption('Falling stars');
    await expect(page.getByLabel('Time of day')).toHaveValue('Day');
    await expect(page.getByLabel('Weather')).toHaveAccessibleDescription(starHint);
    await expect(page.getByText(starHint)).toBeVisible();
    await page.getByLabel('Weather').selectOption('Rain');
    await expect(page.getByText(starHint)).toBeHidden();
    const rain = await page.getByRole('img', { name: 'Rain preview' }).evaluate((element) =>
        getComputedStyle(element).backgroundImage
    );
    await page.getByLabel('Weather').selectOption('Showers');
    const showers = page.getByRole('img', { name: 'Showers preview' });
    await expect.soft(showers).toHaveCSS('background-image', rain);
    for (const name of ['Create world', 'Build']) {
        await button(page, name).click();
    }
    await expect(showers).toHaveCSS('background-image', rain);
    await button(page, 'Enter world').click();
    await expect(showers).toBeHidden();

    await changePlaySpeed(page, '0');
    const storm = await photograph(page, 'storm');
    expect(await storm.evaluate(computeRainbowSpan)).toBeLessThan(.02);
    const darkness = await storm.evaluate(computeSkyBrightness);
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();

    await expect.poll(async () => {
        await changePlaySpeed(page, '0');
        const sky = await photograph(page, 'clearing');
        const span = await sky.evaluate(computeRainbowSpan);
        if (span <= .1) {
            await button(page, 'Back to freeze').click();
            await button(page, 'Resume').click();
        }
        return span;
    }, { intervals: [1800], timeout: 40000 }).toBeGreaterThan(.1);
    expect(await page.getByLabel('Photo preview').evaluate(computeSkyBrightness)).toBeGreaterThan(darkness + 10);
});

test('Falling stars selected in Terrain leave still bright trails after reopening offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await page.getByLabel('Landscape type').selectOption('Blank world');
    await button(page, 'Create terrain').click();
    await page.getByLabel('Weather').selectOption('Falling stars');
    const stars = page.getByRole('img', { name: 'Falling stars preview' });
    await expect(stars).toBeHidden();
    await expect(page.getByLabel('Weather')).toHaveAccessibleDescription(starHint);
    await expect(page.getByText(starHint)).toBeVisible();
    await page.getByRole('checkbox', { name: 'Night' }).check();
    await expect(page.getByText(starHint)).toBeHidden();
    await expect(stars).toBeVisible();
    await button(page, 'Done').click();
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active))
        .toBe(true);
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Build').click();
    await expect(stars).toBeVisible();
    await button(page, 'Enter world').click();
    await expect(stars).toBeHidden();

    await changePlaySpeed(page, '0');
    const night = await photograph(page, 'stars');
    const trail = await night.evaluate(computeTrail);
    expect(trail.length).toBeGreaterThan(12);
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    await page.waitForTimeout(1000);
    await changePlaySpeed(page, '0');
    expect(await (await photograph(page, 'later')).evaluate(computeTrail)).toEqual(trail);
});

async function photographLantern(page: Page, fog: number) {
    const name = 'Lamp-' + fog;
    const world = {
        ...createWorld(name),
        name,
        terrain: { ...createTerrain('Snowlands', 256, 7), weather: 'Snow', night: true, fog }
    };
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Back').click();
    await (await chooseWorldFile(page)).setFiles({
        name: name + '.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(world))
    });
    await expect(worldName(page)).toHaveText(name);
    await button(page, 'Build').click();
    await button(page, 'Enter world').click();
    await changePlaySpeed(page, '0');
    const photo = await photograph(page, name);
    const amber = await photo.evaluate(computeHaloFraction);
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    await button(page, 'Edit world').click();
    return amber;
}

async function photograph(page: Page, name: string) {
    await button(page, 'Photo mode').click();
    const photo = page.getByLabel('Photo preview');
    const png = await photo.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await writeFile(test.info().outputPath(name + '.png'), Buffer.from(png.split(',')[1], 'base64'));
    return photo;
}

function computeHaloFraction(canvas: HTMLCanvasElement) {
    const { width, height } = canvas;
    // Seed 7. The fixed vertical field of view keeps the lamp 43/844 frame heights left of centre.
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    let amber = 0;
    let air = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const dx = ((i / 4) % width - width / 2) * 844 / height + 43;
        const dy = Math.floor(i / 4 / width) * 844 / height - 242;
        const radius = Math.hypot(dx, dy);
        if (radius >= 19 && radius <= 32) {
            air++;
            if (pixels[i] > pixels[i + 2] + 15 && pixels[i] > pixels[i + 1] + 8) {
                amber++;
            }
        }
    }
    return amber / air;
}

function computeRainbowSpan(canvas: HTMLCanvasElement) {
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height * .3).data;
    const warm = new Set<number>();
    const bands = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
        const x = (i / 4) % width;
        const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
        if (red > blue + 10 && red > green + 5) {
            warm.add(x);
        }
        if (warm.has(x) && green > red + 10 && green > blue + 5) {
            bands.add(x);
        }
    }
    return bands.size / Math.min(width, height);
}

function computeSkyBrightness(canvas: HTMLCanvasElement) {
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height * .2).data;
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        total += pixels[i] + pixels[i + 1] + pixels[i + 2];
    }
    return total * 4 / (3 * pixels.length);
}

function computeTrail(canvas: HTMLCanvasElement) {
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height * .3).data;
    const bright = new Map<number, number>();
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 190 && pixels[i + 1] > 190 && pixels[i + 2] > 180) {
            bright.set((i / 4) % width, Math.floor(i / 4 / width));
        }
    }
    let longest: number[] = [];
    let run: number[] = [];
    for (let x = 0; x < width; x++) {
        const y = bright.get(x);
        if (y === undefined || Math.abs(y - Math.floor(run[run.length - 1] / width)) > 3) {
            run = [];
        }
        if (y !== undefined) {
            run.push(y * width + x);
            if (run.length > longest.length) {
                longest = run;
            }
        }
    }
    return longest;
}
