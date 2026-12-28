import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { starterTerrain } from '../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    picture,
    worldFile,
    worldName
} from './studio-controls.ts';

const shortLoop = [{ x: 12.5, z: 27.5, depth: .12 }, { x: 12.5, z: 26.5, depth: .12 }];

async function openLagoon(page: Page, route = shortLoop) {
    const world = { ...createWorld('bay'), name: 'Trout bay', terrain: starterTerrain('Archipelago') };
    const trout: WorldObject = {
        ...createObject(world, 'trout', { x: 13.5, z: 27.5 }),
        sketch: createTrout(),
        solid: false,
        speed: 3,
        swim: {
            mode: 'Follow path',
            radius: 4,
            personality: 'Social',
            schedule: { activeSeconds: 8, restSeconds: 7 },
            route
        }
    };
    const obstacle = { ...createObject(world, 'rock', { x: 19, z: 27.5 }), sketch: createTrout() };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'trout.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [trout, obstacle] }))
    });
    await expect(worldName(page)).toHaveText('Trout bay');
    const before = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'Edit fish').click();
    await button(page, 'Powers').click();
    await button(page, 'Edit swimming').click();
    return before;
}

test('revise the selected swimmer’s loop, recover an invalid path and resume after applying', async ({ page }) => {
    const before = await openLagoon(page);
    const [fish, obstacle] = before.objects;
    await expect(button(page, 'Follow path')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Move point 2')).toBeVisible();
    await button(page, 'Clear path').click();
    await expect(page.getByText('Add a swim point.')).toBeVisible();
    await expect(button(page, 'Done')).toBeDisabled();
    await button(page, 'Undo point').click();
    await button(page, 'Move point 1').press('ArrowLeft');
    await button(page, 'Dive').click();
    const dialog = page.getByRole('dialog', { name: 'Edit swimming' });
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByLabel('Edit loop in 3D')).toBeVisible();
    await picture(page, 'edit-loop');
    const speed = page.getByRole('slider', { name: /Speed/ });
    await expect(speed).toHaveValue('3', { timeout: 1600 });
    await speed.fill('5');
    await button(page, 'Done').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Resume play').click();
    await button(page, 'Edit world').click();
    await page.reload();
    const route = [
        { x: 12, z: 27.5, depth: .12 },
        { x: 12.5, z: 26.5, depth: .12 },
        { x: 12.5, z: 26.5, depth: .32 }
    ];
    expect((await worldFile(page)).world).toEqual({
        ...before,
        objects: [{ ...fish, speed: 5, swim: { ...fish.swim, route } }, obstacle]
    });
});

test('cancel a mode change, apply nearby and switch to free swimming on the same fish', async ({ page }) => {
    const before = await openLagoon(page);
    const [fish, obstacle] = before.objects;
    await button(page, 'Clear path').click();
    await button(page, 'Add right').click();
    await button(page, 'Add right').click();
    await expect(page.getByText('Keep the swim path clear of solid creations.')).toBeVisible();
    await expect(button(page, 'Done')).toBeDisabled();
    await button(page, 'Free swim').click();
    await expect(button(page, 'Done')).toBeEnabled();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await button(page, 'Edit swimming').click();
    await expect(button(page, 'Follow path')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Stay nearby').click();
    await button(page, 'Done').click();
    await button(page, 'Discard edits').click();
    expect((await worldFile(page)).world).toEqual(before);
    await button(page, 'Close').click();
    for (const mode of ['Stay nearby', 'Free swim']) {
        await button(page, 'Resume play').click();
        await button(page, 'Edit fish').click();
        await button(page, 'Powers').click();
        await button(page, 'Edit swimming').click();
        await button(page, mode).click();
        await button(page, 'Done').click();
        await button(page, 'Apply changes').click();
        await expect(button(page, 'Saved')).toBeVisible();
        expect((await worldFile(page)).world.objects).toEqual([
            { ...fish, swim: { ...fish.swim, mode, route: [] } },
            obstacle
        ]);
        await button(page, 'Close').click();
    }
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects[0].swim?.mode).toBe('Stay nearby');
});

test('move points by drag and tap on a narrow screen, keeping the preview and undo in reach', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openLagoon(page);
    const handle = button(page, 'Move point 1');
    const overlay = page.getByLabel('Edit loop in 3D');
    const dialog = page.getByRole('dialog', { name: 'Edit swimming' });
    await expect(button(page, 'Done')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Undo point')).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const origin = (await handle.boundingBox())!;
    await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
    await page.mouse.down();
    await page.mouse.move(origin.x - 5, origin.y + origin.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await handle.boundingBox())!.x).toBeLessThan(origin.x - 6);
    await button(page, 'Undo point').click();
    await expect.poll(async () => (await handle.boundingBox())!.x).toBeCloseTo(origin.x, 0);
    const picker = page.getByLabel('Point to move');
    await picker.selectOption({ label: 'Point 1 · 0.12 m' });
    await expect.soft(handle.locator('text')).toHaveText('1', { timeout: 1600 });
    await expect(button(page, 'Enlarge path map')).toBeInViewport({ ratio: .98, timeout: 1600 });
    await button(page, 'Enlarge path map').click();
    const map = page.getByLabel('Path from above');
    await expect(map).toBeInViewport({ ratio: .98 });
    expect((await map.boundingBox())!.width).toBeGreaterThanOrEqual(184);
    await expect(map.locator('text')).toHaveText('1');
    await expect(handle).toBeInViewport({ ratio: .98 });
    await picture(page, 'expanded-path');
    await button(page, 'Shrink path map').click();
    await expect(button(page, 'Undo point')).toBeInViewport({ ratio: .98 });
    const box = (await overlay.boundingBox())!;
    // Tap clear water beyond the first handle's touch target.
    const position = { x: box.width / 2 + box.height / 10, y: box.height / 2 };
    if (hasTouch) {
        await overlay.tap({ position });
    }
    else {
        await overlay.click({ position });
    }
    await expect(picker).toHaveValue('');
    await picture(page, 'edit-loop-narrow');
    await button(page, 'Done').click();
    await button(page, 'Apply changes').click();
    const fish = (await worldFile(page)).world.objects[0];
    const [moved, ...unchanged] = fish.swim!.route;
    // One screen pixel at this size can round to the next 10 cm grid point.
    expect(Math.abs(moved.x - 14.3)).toBeLessThan(.11);
    expect(Math.abs(moved.z - 27.5)).toBeLessThan(.11);
    expect(moved.depth).toBe(.12);
    expect(unchanged).toEqual([{ x: 12.5, z: 26.5, depth: .12 }]);
});

test('shorten a saved 32-point loop and undo removal on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const route = Array.from({ length: 32 }, (_, index) => shortLoop[index % 2]);
    await openLagoon(page, route);
    const undo = button(page, 'Undo point');
    const remove = button(page, 'Remove last point');
    await expect(undo).toBeDisabled();
    await page.getByLabel('Edit loop in 3D').click({ position: { x: 20, y: 20 } });
    await expect(page.getByText('Remove the last point to make room.')).toBeVisible();
    await expect(remove).toBeInViewport({ ratio: 1 });
    await expect(undo).toBeInViewport({ ratio: 1 });
    await remove.press('Enter');
    await expect(button(page, 'Add left')).toBeEnabled();
    await undo.click();
    await expect(button(page, 'Move point 32')).toBeVisible();
    await remove.click();
    await button(page, 'Done').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects[0].swim?.route).toEqual(route.slice(0, -1));
});
