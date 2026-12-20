import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { terrainCell } from '../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

async function tap(page: Page, ...labels: string[]) {
    for (const label of labels) {
        await button(page, label).click({ timeout: 6000 });
    }
}

async function draw(page: Page, name: 'fish' | 'bird' | 'house') {
    await tap(page, 'Draw mine');
    if (name === 'fish') {
        await drawRecipe(page, name, [
            [3, 'Pencil', [21, 31, 30, 25, 39, 29, 44, 25, 44, 39, 39, 35, 30, 39, 21, 31], [29, 30]],
            [2, 'Brush', [33, 28, 33, 36]],
            [0, 'Brush', [26, 31]]
        ]);
    }
    else if (name === 'bird') {
        await drawRecipe(page, name, [
            [5, 'Pencil', [15, 18, 31, 29, 42, 24, 38, 32, 45, 34, 31, 37, 15, 18], [32, 32]],
            [2, 'Brush', [39, 32, 44, 32]]
        ]);
    }
    else {
        await drawRecipe(page, name, [[6, 'Pencil', [19, 28, 31, 18, 44, 28, 44, 43, 19, 43, 19, 28], [30, 32]], [
            3,
            'Brush',
            [31, 35, 31, 43]
        ]]);
    }
    await tap(page, 'Make 3D');
    await page.getByLabel('Creation workshop', { exact: true }).waitFor();
    if (await button(page, 'Use shape').isVisible()) {
        await tap(page, 'Use shape');
    }
}

for (const compact of [false, true]) {
    test(
        'fish, bird and house stay in one world while a fourth drawing is unfinished' +
            (compact ? ' · compact rotation' : ''),
        async ({ page, context }) => {
            if (compact) {
                await page.setViewportSize({ width: 320, height: 568 });
                await page.emulateMedia({ reducedMotion: 'reduce' });
            }
            await page.goto('/');
            if (compact) {
                await tap(page, 'Settings');
                await page.getByLabel('Graphics quality').selectOption('Low');
                await tap(page, 'Close');
            }
            await tap(page, 'Start drawing');
            await draw(page, 'fish');
            await tap(page, 'Bring to life', 'Swim', 'Choose world', 'Archipelago', 'Keep here');
            await expect(page.getByText('Lives here · Archipelago')).toBeVisible();
            await expect(button(page, 'Keep here')).toBeHidden();
            await page.keyboard.down('w');
            await expect(page.getByText(/Away from home/)).toBeVisible();
            await page.keyboard.up('w');
            await expect(button(page, 'Keep here')).toBeEnabled();
            await picture(page, 'cove');
            await tap(page, 'Keep here', 'Draw another');
            const { world: lake } = await worldFile(page);
            expect(lake.objects).toHaveLength(1);
            const [fish] = lake.objects;
            expect(fish.swim?.homeDepth).toBeGreaterThan(0);
            await tap(page, 'Close');
            if (compact) {
                await page.setViewportSize({ width: 568, height: 320 });
            }
            await draw(page, 'bird');
            await tap(page, 'Bring to life', 'Fly', 'Preview here', 'Fly above swimmer');
            if (compact) {
                await tap(page, 'Position');
                await expect(page.getByText(/Preview · Archipelago · Air/)).toHaveText(
                    /· -?\d+(?:\.\d{1,2})?, -?\d+(?:\.\d{1,2})? · \d+°$/
                );
            }
            await tap(page, 'Keep here · Take flight');
            await expect(button(page, 'Ascend')).toBeVisible();
            await expect(page.getByText('Lives here · Archipelago')).toBeVisible();
            await expect(button(page, 'Return home')).toBeHidden();
            await page.keyboard.down('r');
            await expect(page.getByText(/Away from home/)).toBeVisible();
            await page.keyboard.up('r');
            await picture(page, 'bird');
            await tap(page, 'Keep here', 'Draw another');
            const { world: sky } = await worldFile(page);
            expect(sky.id).toBe(lake.id);
            expect(sky.objects).toHaveLength(2);
            expect(sky.objects).toContainEqual(fish);
            const bird = sky.objects.find((item) => item.id !== fish.id)!;
            expect(bird.height).toBeGreaterThan(4);
            expect(Math.hypot(bird.x - fish.x, bird.z - fish.z)).toBeLessThan(1);
            await tap(page, 'Close');
            if (compact) {
                await page.setViewportSize({ width: 320, height: 568 });
            }
            await draw(page, 'house');
            await tap(page, 'Bring into my world', 'Bank near swimmer', 'Rotate', 'Rotate');
            await picture(page, 'bank');
            await tap(page, 'Keep here');
            await expect(button(page, 'Draw another')).toBeVisible();
            const { world } = await worldFile(page);
            expect(world.objects).toHaveLength(3);
            expect(world.id).toBe(lake.id);
            expect(world.objects).toContainEqual(bird);
            expect(world.objects).toContainEqual(fish);
            const house = world.objects.find((item) => item.id !== bird.id && item.id !== fish.id)!;
            expect(Math.hypot(house.x - fish.x, house.z - fish.z)).toBeLessThan(12);
            const shore = (x: number, z: number) =>
                terrainCell(world.terrain!, { x: Math.floor(x), y: -1, z: Math.floor(z) });
            expect(shore(fish.x, fish.z)).toBe('Water');
            expect(shore(house.x, house.z)).toBe('Wood');
            // The painted door starts on +Z. Two quarter turns face the cove north of the pier.
            expect(house.turns).toBe(2);
            expect(shore(house.x, house.z - 1)).toBe('Water');
            await tap(page, 'Close', 'Move again');
            await placementPrecision(page);
            const height = page.getByRole('spinbutton', { name: 'Height (m)' });
            await height.fill('0.1');
            await tap(page, 'Hide tools');
            await expect(height).toBeHidden();
            await tap(page, 'Keep here');
            await expect(page.getByText(/lives here · Saved/)).toBeVisible();
            const { world: changed } = await worldFile(page);
            expect(changed.id).toBe(lake.id);
            expect(changed.objects).toEqual([...sky.objects, { ...house, height: .1 }]);
            await tap(page, 'Close', 'Undo');
            expect((await worldFile(page)).world.objects).toEqual(world.objects);
            await tap(page, 'Close', 'Redo', 'Draw another', 'Draw mine');
            await drawRecipe(page, 'fourth', [[4, 'Brush', [23, 21, 41, 41]]]);
            await expect(button(page, 'Saved')).toBeVisible();
            const { world: draft } = await worldFile(page);
            expect(draft.sketch.grid).toContain(5);
            if (compact) {
                await tap(page, 'Close', 'Home screen');
                await expect(button(page, 'Continue')).toBeVisible();
            }
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await context.setOffline(true);
            await page.reload();
            if (compact) {
                await tap(page, 'Continue');
                await expect(button(page, 'Make 3D')).toBeVisible();
            }
            const { world: restored } = await worldFile(page);
            expect(restored.id).toBe(world.id);
            expect(restored.objects).toEqual(changed.objects);
            expect(restored.sketch).toEqual(draft.sketch);
        }
    );
}
test('a preview is distinct from a saved home and retrying the same spot leaves one house', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await tap(page, 'Start drawing');
    await draw(page, 'house');
    await tap(page, 'Bring into my world');
    await expect(button(page, 'Preview')).toBeVisible();
    await expect(button(page, 'Saved')).toHaveCount(0);
    await expect(page.locator('.placement-world').getByText('Fjordfall')).toBeVisible();
    await expect(button(page, 'Keep here')).toBeInViewport({ ratio: .98 });
    await picture(page, 'before');
    await button(page, 'Keep here').dblclick();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await picture(page, 'after');
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    await tap(page, 'Close', 'Move again', 'Rotate', 'Keep here');
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { world: rotated } = await worldFile(page);
    expect(rotated.objects).toHaveLength(1);
    expect(rotated.objects[0].id).toBe(world.objects[0].id);
    expect(rotated.objects[0].turns).not.toBe(world.objects[0].turns);
});

test('a failed archive keeps the intended pose through an offline interruption', async ({ page, context }) => {
    await page.goto('/');
    await tap(page, 'Start drawing', 'Try the trout', 'Make 3D', 'Bring into my world', 'Rotate', 'Air');
    await expect(button(page, 'Preview')).toBeVisible();
    await placementPrecision(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    const z = page.getByRole('spinbutton', { name: 'Z', exact: true });
    const position = { x: Number(await x.inputValue()), z: Number(await z.inputValue()) };
    await failDatabaseOpen(page, 'fjordfall-library', 'once');
    await tap(page, 'Keep here');
    await expect(page.getByText(/Your draft is still here/).first()).toBeVisible();
    await expect(button(page, 'Keep here')).toBeEnabled();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();

    await placementPrecision(page);
    await expect(x).toHaveValue(String(position.x));
    await expect(z).toHaveValue(String(position.z));
    await tap(page, 'Keep here');
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0]).toMatchObject({ ...position, turns: 1, height: 4 });
});
