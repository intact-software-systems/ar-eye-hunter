import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { proposeTravel } from '../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { starterTerrain } from '../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { advanceFrames } from './rendering-checks.ts';
import { button, picture, worldName } from './studio-controls.ts';

const start = new Date('2026-01-01T12:00:00Z');

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: start });
});

async function move(page: Page, key: string, frames: number) {
    await page.keyboard.down(key);
    await advanceFrames(page, frames);
    await page.keyboard.up(key);
}

// Check the bark across the path, outside the red vehicle's silhouette.
async function seeBranch(page: Page, name: string) {
    const frame = await page.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css' });
    const bark = await page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data, width } = context.getImageData(0, 0, image.width, image.height);
        let count = 0;
        for (let y = 300; y < 580; y++) {
            for (let x = 0; x < width; x++) {
                if (y < 470 && x > 70 && x < width - 70) {
                    continue;
                }
                const i = (y * width + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if (r > 60 && r < 150 && g < 90 && b < 85 && r > g + 18) {
                    count++;
                }
            }
        }
        return count;
    }, frame.toString('base64'));
    expect(bark).toBeGreaterThan(500);
}

async function northSouthPosition(page: Page) {
    await button(page, 'Map').click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    const coordinates = /You · -?\d+, (-?\d+) ·/.exec(await map.innerText());
    if (!coordinates) {
        throw Error('No player position on the map');
    }
    await button(page, 'Back').click();
    await advanceFrames(page, 1);
    return Number(coordinates[1]);
}

async function enterMeadow(page: Page, action?: 'Drive' | 'Fly') {
    const base = createWorld('branch');
    const world = { ...base, terrain: starterTerrain('Archipelago'), name: 'Branch crossing' };
    const grid = world.sketch.grid.map((_, i) => i % 64 < 12 && i < 6 * 64 ? 3 : 0);
    const body = createObject({ ...world, sketch: { ...world.sketch, grid } }, 'runner', { x: -2.5, z: 8 });
    const vehicle = action && proposeTravel(world, { ...body, turns: 2 }, action);
    if (typeof vehicle === 'string') {
        throw Error(vehicle);
    }
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'meadow.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: vehicle ? [vehicle] : [] }))
    });
    await expect(worldName(page)).toHaveText('Branch crossing');
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 2);
    // Step west to face the middle of the branch from the same lane on each trip.
    await move(page, 'a', 8);
    if (vehicle) {
        await button(page, 'Drive Creation 1').click();
        await advanceFrames(page, 4);
        await expect(button(page, 'Exit Creation 1')).toBeVisible();
    }
}

test('on foot the branch stops a direct walk but leaves a route around the end', async ({ page }) => {
    await enterMeadow(page);
    for (let i = 0; i < 3; i++) {
        await page.mouse.move(64, 385);
        await page.mouse.down();
        await page.mouse.move(326, 385, { steps: 3 });
        await page.mouse.up();
        await advanceFrames(page, 2);
    }
    await seeBranch(page, 'fallen');
    await move(page, 'w', 19);
    const hint = page.getByText(/Fallen branch.*around.*drive.*fly/);
    await expect(hint).toBeInViewport({ ratio: .99, timeout: 2500 });
    await picture(page, 'blocked');
    expect(await northSouthPosition(page)).toBe(13);
    await move(page, 'a', 10);
    await move(page, 'w', 11);
    await expect(hint).toBeHidden();
    await picture(page, 'around');
    expect(await northSouthPosition(page)).toBeGreaterThan(14);
});

test('a wheeled drawing noses up to the branch, lifts it and rolls through', async ({ page }) => {
    await enterMeadow(page, 'Drive');
    await picture(page, 'approach');
    await move(page, 'w', 13);
    await seeBranch(page, 'contact');
    await move(page, 'w', 2);
    await picture(page, 'lifting');
    expect(await northSouthPosition(page)).toBeLessThanOrEqual(13);
    await move(page, 'w', 16);
    await picture(page, 'through');
    expect(await northSouthPosition(page)).toBeGreaterThan(14);
});

test('a winged drawing can clear the branch from above', async ({ page }) => {
    await enterMeadow(page, 'Fly');
    await move(page, 'r', 10);
    await seeBranch(page, 'above');
    await move(page, 'w', 20);
    await picture(page, 'over');
    expect(await northSouthPosition(page)).toBeGreaterThan(14);
});
