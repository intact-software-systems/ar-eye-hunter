import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { computeStroke } from '../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { GRID_SIZE } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createTerrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld, type FjordWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';
import { chooseWorldFile, openEditorSettings } from './worlds-controls.ts';

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });

function jellyfish() {
    const world = createWorld('shore');
    let grid = world.sketch.grid;
    function stroke(ink: number, tool: 'Brush' | 'Pencil' | 'Fill', path: number[][]) {
        const points = path.map(([x, y]) => y * GRID_SIZE + x);
        grid = computeStroke(grid, { ink, tool, points });
    }
    stroke(5, 'Brush', [[16, 32], [14, 43], [18, 50], [15, 55]]);
    stroke(5, 'Brush', [[29, 34], [25, 44], [29, 54]]);
    stroke(5, 'Brush', [[41, 33], [45, 44], [40, 53]]);
    stroke(5, 'Brush', [[49, 31], [52, 42], [49, 46]]);
    stroke(7, 'Pencil', [
        [9, 34],
        [10, 25],
        [15, 17],
        [23, 12],
        [37, 11],
        [46, 15],
        [52, 22],
        [55, 33],
        [47, 36],
        [40, 33],
        [32, 37],
        [24, 33],
        [16, 36],
        [9, 34]
    ]);
    stroke(7, 'Fill', [[31, 26]]);
    return { ...world, sketch: { ...world.sketch, grid } };
}

function racer(): FjordWorld {
    const world = createWorld('road');
    let grid = world.sketch.grid;
    const at = (x: number, y: number) => y * GRID_SIZE + x;
    grid = computeStroke(grid, { ink: 4, tool: 'Rectangle', points: [at(5, 33), at(60, 42)] });
    grid = computeStroke(grid, { ink: 4, tool: 'Fill', points: [at(24, 37)] });
    grid = computeStroke(grid, { ink: 4, tool: 'Rectangle', points: [at(20, 21), at(40, 33)] });
    grid = computeStroke(grid, { ink: 7, tool: 'Fill', points: [at(24, 26)] });
    for (const x of [10, 41]) {
        grid = computeStroke(grid, { ink: 14, tool: 'Ellipse', points: [at(x, 36), at(x + 13, 49)] });
        grid = computeStroke(grid, { ink: 14, tool: 'Fill', points: [at(x + 6, 42)] });
    }
    return {
        ...world,
        sketch: { ...world.sketch, grid },
        terrain: { ...createTerrain('Grasslands', 256, 1), dayCycleMinutes: 10 }
    };
}

async function importDrawing(page: Page, world: FjordWorld) {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Worlds').click();
    const chooser = await chooseWorldFile(page);
    await chooser.setFiles({
        name: world.id + '.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(world))
    });
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
}

async function dusk(page: Page) {
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    await page.getByText('Weather time-lapse', { exact: true }).click();
    await page.getByRole('slider', { name: 'Weather time' }).fill('150');
    return page.getByLabel('Photo preview');
}

test('navy tyres stay darker than grass on low graphics', async ({ page }) => {
    await importDrawing(page, racer());
    for (const name of ['Launch as…', 'Vehicle', 'Fjordfall · 0 objects', 'Start driving']) {
        await button(page, name).click();
    }
    await button(page, 'Edit world').waitFor();
    const photo = await dusk(page);
    await expect(async () => {
        // Compare the lower halves of both tyres against the adjacent grass in the fixed 273×590 frame.
        const [grass, rear, front] = await photo.evaluate((canvas: HTMLCanvasElement) => {
            const context = canvas.getContext('2d')!;
            return [56, 70, 170].map((x) => Array.from(context.getImageData(x, 321, 1, 1).data));
        });
        expect(luminance(grass) / luminance(rear)).toBeGreaterThan(2);
        expect(luminance(grass) / luminance(front)).toBeGreaterThan(2);
    }).toPass({ timeout: 5000 });
    await picture(page, 'navy-tyres-at-dusk');
});

test('violet jellyfish strands stand out against the sea on low graphics', async ({ page }) => {
    await importDrawing(page, jellyfish());
    for (const action of ['Swim', 'Choose world', 'Archipelago', 'Keep here · 50%']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    for (const name of ['Edit world', 'Deselect', 'Nature', 'Details']) {
        await button(page, name).click();
    }
    await page.getByLabel('Day cycle').selectOption('10');
    for (const name of ['Done', 'Creation 1', 'Visit creation']) {
        await button(page, name).click();
    }
    const photo = await dusk(page);
    await expect(async () => {
        const band = await photo.evaluate((canvas: HTMLCanvasElement) => {
            const { width, height } = canvas;
            const surface = canvas.getContext('2d')!;
            const strip = surface.getImageData(
                0,
                Math.round(height * .526),
                Math.round(width * .75),
                Math.round(height * .055)
            );
            return { width: strip.width, pixels: Array.from(strip.data) };
        });
        const { violet, separated } = strandContrast(band);
        expect(violet).toBeGreaterThan(500);
        expect(separated).toBeGreaterThan(30);
    }).toPass({ timeout: 5000 });
    await picture(page, 'violet-strands-at-dusk');
});

function luminance([r, g, b]: number[]) {
    function linear(value: number) {
        const channel = value / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    }
    return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b) + .05;
}

function strandContrast({ width, pixels }: { width: number; pixels: number[]; }) {
    // Scan across the swaying strands below the bell. The lit side changes with the camera.
    let violet = 0;
    let separated = 0;
    for (let y = 0; y * width * 4 < pixels.length; y++) {
        let water = 0;
        for (let x = 10; x < width; x++) {
            const i = (width * y + x) * 4;
            const [r, g, b] = pixels.slice(i, i + 3);
            if (g > r + 20 && b < g + 10) {
                water = luminance([r, g, b]);
            }
            if (r > g + 6 && b > r + 12 && b > g + 23) {
                violet++;
            }
            if (water && b > g + 18 && luminance([r, g, b]) / water > 1.35) {
                separated++;
            }
        }
    }
    return { violet, separated };
}
