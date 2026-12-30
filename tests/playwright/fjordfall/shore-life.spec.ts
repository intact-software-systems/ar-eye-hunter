import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { proposeTravel } from '../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { starterTerrain } from '../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { advanceFrames } from './rendering-checks.ts';
import { button, drawInQuickWorld, picture, worldFile, worldName } from './studio-controls.ts';

const start = new Date('2026-01-01T12:00:00Z');

async function chooseWorld(page: Page, quiet: boolean) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: start });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await page.getByLabel('Graphics quality').selectOption('High');
    if (quiet) {
        await page.getByLabel('Ambient wildlife').selectOption('Off');
    }
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    if (quiet) {
        await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    }
}

async function move(page: Page, key: string, frames: number) {
    await page.keyboard.down(key);
    try {
        await advanceFrames(page, frames);
    }
    finally {
        await page.keyboard.up(key);
    }
}

// Sample the scene between the HUD rails. Broad colour ranges allow for antialiasing and light.
async function shoreline(page: Page, name: string) {
    const frame = await page.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css' });
    return page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data, width } = context.getImageData(0, 0, image.width, image.height);
        let shell = 0, foam = 0, pebbles = 0, car = 0, reedsOnRoof = 0;
        for (let y = 110; y < 670; y++) {
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if (x > 100 && x < 290 && y < 380 && r > 125 && r > g + 25 && g > b + 48) {
                    shell++;
                }
                if (y > 215 && y < 370 && r > 195 && g > 232 && b > 220) {
                    foam++;
                }
                if (y > 515 && r > g && g > b + 5 && r - g < 32) {
                    pebbles++;
                }
                if (x > 100 && x < 290 && y > 375 && y < 500) {
                    if (r > g + 40) {
                        car++;
                    }
                    if (g > r + 30 && g > b + 10) {
                        reedsOnRoof++;
                    }
                }
            }
        }
        return { shell, foam, pebbles, car, reedsOnRoof };
    }, frame.toString('base64'));
}

test('swim from Wake into the archipelago and leave the trail freely', async ({ page }) => {
    await chooseWorld(page, false);
    await drawInQuickWorld(page, 'Archipelago');
    for (const action of ['Ideas', 'Use starter', 'More tools', 'Pose', 'Choose how to play', 'Swim now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 3);
    await picture(page, 'trout');
    await move(page, 'w', 13);
    const ripples = await shoreline(page, 'ripples');
    expect(ripples.foam).toBeGreaterThan(100);
    await move(page, 'd', 5);
    await move(page, 'w', 9);
    await picture(page, 'turn');
    await advanceFrames(page, 34);
    await picture(page, 'rest');
    await expect(button(page, 'Dive')).toBeInViewport();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].swim).toBeDefined();
});

test('walk to the quiet shore and turn away without accepting a task', async ({ page }) => {
    await chooseWorld(page, true);
    await button(page, 'Archipelago').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 2);
    // Aim just past a half turn to face the shell west of spawn.
    for (let i = 0; i < 3; i++) {
        await page.mouse.move(64, 385);
        await page.mouse.down();
        await page.mouse.move(353, 385, { steps: 3 });
        await page.mouse.up();
        await advanceFrames(page, 2);
    }
    const meadow = await shoreline(page, 'spawn');
    expect(meadow.shell).toBeGreaterThan(500);
    // Step around the east end of the fallen branch and rejoin the line to the shell.
    await move(page, 'a', 5);
    await move(page, 'w', 18);
    await move(page, 'd', 5);
    await picture(page, 'approach');
    await move(page, 'w', 7);
    await picture(page, 'bank');
    await button(page, 'Map').click();
    await expect(page.getByRole('dialog', { name: 'Exploration map' })).toContainText(/You · -[23], 1[67] ·/);
    await button(page, 'Back').click();
    await move(page, 's', 7);
    await move(page, 'a', 5);
    await move(page, 's', 18);
    await move(page, 'd', 5);
    await picture(page, 'return');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeVisible();
});

test('drive a wheeled drawing to the water and let the bank settle', async ({ page }) => {
    const base = createWorld('shore');
    const world = { ...base, name: 'Shore drive', terrain: starterTerrain('Archipelago') };
    const grid = base.sketch.grid.map((_, i) => i % 64 < 12 && i < 6 * 64 ? 3 : 0);
    const body = createObject({ ...world, sketch: { ...world.sketch, grid } }, 'car', { x: 0, z: 8 });
    const car = proposeTravel(world, { ...body, turns: 2 }, 'Drive');
    if (typeof car === 'string') {
        throw Error(car);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: start });
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'drive.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [car] }))
    });
    await expect(worldName(page)).toHaveText('Shore drive');
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 3);
    await picture(page, 'road');
    await move(page, 'w', 18);
    const drive = await shoreline(page, 'pebbles');
    expect(drive.pebbles).toBeGreaterThan(150);
    await move(page, 'w', 4);
    await picture(page, 'crossing');
    await advanceFrames(page, 32);
    const stopped = await shoreline(page, 'stopped');
    expect(stopped.pebbles).toBeLessThan(drive.pebbles);
    expect(stopped.car).toBeGreaterThan(16000);
    expect(stopped.reedsOnRoof).toBeLessThan(50);
    await expect(button(page, 'Exit Creation 1')).toBeInViewport();
    await expect(page.getByRole('dialog')).toHaveCount(0);
});
