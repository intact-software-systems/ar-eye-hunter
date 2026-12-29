import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { lagoonSites } from '../../../apps/fjordfall/src/terrain/lagoon-sites.ts';
import { createTerrain, type TerrainMaterial } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimmingWater } from '../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { protectedCell } from '../../../apps/fjordfall/src/terrain/voxel-world.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button } from './studio-controls.ts';

test('closing each preview releases its WebGL context and leaves the workshop available', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const workshop = page.getByLabel('Creation workshop');
    for (let pass = 1; pass <= 5; pass++) {
        await button(page, 'Bring to life').click();
        const canvas = page.getByLabel('Swimming preview');
        await expect(canvas).toBeVisible();
        const gl = await canvas.evaluateHandle((node: HTMLCanvasElement) => node.getContext('webgl2')!);
        await button(page, 'Cancel').click();
        await expect(canvas).toHaveCount(0);
        await expect.poll(() => gl.evaluate((context) => context.isContextLost())).toBe(true);
        await gl.dispose();
        expect(await workshop.evaluate((node: HTMLCanvasElement) => node.getContext('webgl2')!.isContextLost())).toBe(
            false
        );
    }
});

function island(name: string) {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { water, shore } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
    const edits: Record<string, TerrainMaterial> = {};
    if (name === 'edited') {
        for (let x = -32; x < 32; x++) {
            for (let z = -32; z < 32; z++) {
                const column = Math.floor(water.x) + x;
                const row = Math.floor(water.z) + z - 32;
                edits[(protectedCell(column, row) ? column + 64 : column) + ',-4,' + row] = 'Rock';
            }
        }
    }
    const world = {
        ...createWorld('island'),
        name,
        game: { spawn: shore, seconds: 600, goal: 100, teams: false, instructions: '', objectives: [] },
        terrain: { ...terrain, edits }
    };
    const trout: WorldObject = {
        ...createObject(world, 'trout', water),
        sketch: createTrout(),
        speed: 2,
        solid: false,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
    const school: WorldObject[] = [];
    if (name === 'dense') {
        const grid = Array<number>(4096).fill(0);
        for (const offset of [0, 1, 2, 3, 6, 7, 64, 65, 66, 67, 68, 69, 128, 129, 130, 131, 134, 135]) {
            grid[offset] = 3;
        }
        for (let z = -4; z >= -48 && school.length < 63; z -= 2) {
            for (let x = -12; x <= 12 && school.length < 63; x += 2) {
                const point = { x: water.x + x, z: water.z + z };
                if (swimmingWater(terrain, point, { radius: .5, height: .7 })) {
                    school.push({
                        ...trout,
                        ...point,
                        id: 'fish-' + school.length,
                        sketch: { ...trout.sketch, grid, depth: 2 },
                        swim: { mode: 'Free swim', personality: 'Social', radius: 6, route: [] }
                    });
                }
            }
        }
        expect(school).toHaveLength(63);
    }
    return { ...world, objects: name === 'empty' ? [] : [...school, trout] };
}

function distribution(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = (p: number) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(2));
    return { p50: percentile(.5), p95: percentile(.95), max: percentile(1) };
}

for (const name of ['empty', 'single', 'dense', 'edited']) {
    test('island frames ' + name, async ({ page }, info) => {
        const world = island(name);
        const play = new SoloPlay(world);
        const ticks: number[] = [];
        for (let i = 0; i < 360; i++) {
            const start = performance.now();
            const frame = play.advance(1 / 60, idleInput);
            if (i >= 60) {
                ticks.push(performance.now() - start);
            }
            expect(frame.poses).toHaveLength(world.objects.length);
        }
        if (world.objects.length) {
            const pose = play.advance(0, idleInput).poses.find((p) => p.id === 'trout')!;
            const initial = world.objects.at(-1)!;
            expect(Math.hypot(pose.x - initial.x, pose.z - initial.z)).toBeGreaterThan(.1);
        }
        await page.goto('/#studio');
        await button(page, 'Worlds').click();
        await page.getByLabel('Import world').setInputFiles({
            name: 'island.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(world))
        });
        await expect(button(page, 'Worlds')).toHaveText(name);
        await button(page, 'Build').click();
        await expect(page.getByLabel('Fjordfall landscape')).toBeVisible();
        const monitor = await page.evaluateHandle(() => {
            const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Fjordfall landscape"]')!;
            const gl = canvas.getContext('webgl2')!;
            const original = gl.drawElements.bind(gl);
            const data = { start: 0, animationFrames: 0, frames: [] as number[], heap: [] as number[] };
            document.addEventListener('click', () => data.start = performance.now(), { capture: true, once: true });
            function count() {
                if (data.frames.length > 0) {
                    data.animationFrames++;
                }
                if (data.frames.length < 71) {
                    requestAnimationFrame(count);
                }
            }
            requestAnimationFrame(count);
            let lastFrame: number | undefined;
            gl.drawElements = (...args) => {
                original(...args);
                if (!data.start || lastFrame === data.animationFrames || !canvas.closest('.play')) {
                    return;
                }
                lastFrame = data.animationFrames;
                data.frames.push(performance.now());
                const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; }; }).memory;
                if (memory) {
                    data.heap.push(memory.usedJSHeapSize);
                }
            };
            return data;
        });
        await button(page, 'Enter world').click();
        await expect(button(page, 'Edit world')).toBeVisible();
        await expect(page.getByText('Leaderboard', { exact: true })).toBeVisible();
        await expect.poll(() => monitor.evaluate((data) => data.frames.length), { timeout: 90000 })
            .toBeGreaterThanOrEqual(71);
        const { start, frames, heap, animationFrames } = await monitor.jsonValue();
        expect(animationFrames).toBeLessThanOrEqual(72);
        expect(animationFrames).toBeGreaterThanOrEqual(69);
        const intervals = frames.slice(11, 71).map((time, i) => time - frames[10 + i]);
        const result = {
            name,
            profile: info.project.name,
            objects: world.objects.length,
            edits: Object.keys(world.terrain.edits).length,
            firstMs: Math.round(frames[0] - start),
            intervalMs: distribution(intervals),
            tickMs: distribution(ticks),
            peakSampledHeapMiB: heap.length ? Math.round(Math.max(...heap) / 1048576) : null
        };
        console.log('ISLAND', JSON.stringify(result));
        await writeFile(
            info.outputPath('island.json'),
            JSON.stringify({ result, frames, ticks, heap, start, animationFrames })
        );
        await info.attach('island.json', {
            contentType: 'application/json',
            path: info.outputPath('island.json')
        });
    });
}
