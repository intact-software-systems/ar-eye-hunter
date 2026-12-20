import { expect, test } from '@playwright/test';

import { createSketch, GRID_SIZE } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { wholeCreation } from '../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { createClip } from '../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createPart } from '../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

function drawing(rows: string[]) {
    const sketch = createSketch();
    const grid = [...sketch.grid];
    rows.forEach((row, y) => Array.from(row).forEach((ink, x) => grid[(y + 29) * GRID_SIZE + x + 27] = Number(ink)));
    return { ...sketch, grid, depth: 1 };
}

test('a robot can try a hop, leave the wing behind and tune only its copy', async ({ page }) => {
    const world = createWorld('bay');
    const bird = {
        ...createObject(world, 'bird', { x: 0, z: 8 }),
        name: 'Bird',
        sketch: drawing(['000033', '000313', '3333332', '03333', '0022'])
    };
    const robot = {
        ...createObject(world, 'robot', { x: 4, z: 6 }),
        name: 'Robot',
        sketch: drawing(['00999', '00919', '099999', '9099909', '00999', '00909'])
    };
    const hop = { ...wholeCreation(bird), id: 'hop', ability: 'Automatic', clip: createClip('Bounce', 'y', 4) };
    const wing = {
        ...createPart({ id: 'wing', name: 'Wing', light: '#ff0000', blocks: [31 * GRID_SIZE + 28] }),
        ability: 'Automatic',
        clip: createClip('Flap', 'x', 1)
    };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    const other = { ...bird, name: 'Sparrow', id: robot.id, parts: [hop] };
    await page.getByLabel('Import world').setInputFiles({
        name: 'flock.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...createWorld('flock'), name: 'Flock', objects: [other] }))
    });
    await expect(button(page, 'Sparrow')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'friends.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [{ ...bird, parts: [hop, wing] }, robot] }))
    });
    for (const name of ['Robot', 'Animate', 'Borrow movement']) {
        await button(page, name).click({ timeout: 4000 });
    }
    await expect(page.getByText('No matching joint for Wing.')).toBeVisible();
    await expect(page.getByLabel('Movement from').locator('option').filter({ hasText: 'Sparrow' })).toHaveCount(1, {
        timeout: 2000
    });
    await button(page, 'Replay recording').click();
    await picture(page, 'hop');
    await button(page, 'Cancel borrowing').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Borrow movement').click();
    await button(page, 'Copy movement').click();
    await page.getByRole('group', { name: 'Playback' }).getByLabel('Speed').fill('2');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world: saved } = await worldFile(page);
    expect(saved.objects[0].parts).toEqual([hop, wing]);
    expect(saved.objects[1].parts).toMatchObject([{ whole: true, clip: { name: 'Bounce', speed: 2 } }]);
    expect(saved.objects[1].sketch.grid).toEqual(robot.sketch.grid);
});
