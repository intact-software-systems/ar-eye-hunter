import { expect, test } from '@playwright/test';

import { terrainCell } from '../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test('choose an island preview from dry ground and keep the drawing on water without adding movement', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const name of ['Choose world', 'Blank world', 'Ideas', 'Use starter', 'Make 3D', 'Place preview', 'Water']) {
        await button(page, name).click();
    }
    const visit = button(page, 'Visit Archipelago');
    await expect(visit).toBeInViewport({ ratio: .98, timeout: 2200 });
    await visit.click();
    const preview = page.getByRole('dialog', { name: 'Water in Archipelago' });
    await expect(preview).toContainText(/new world/i, { timeout: 1800 });
    await picture(page, 'island');
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(button(page, 'Place here')).toBeDisabled();
    const original = (await worldFile(page)).world;
    expect(original.objects).toHaveLength(0);
    await button(page, 'Close').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await visit.click();
    const keep = preview.getByRole('button', { name: 'Keep here', exact: true });
    await expect(keep).toBeInViewport({ ratio: .98 });
    await keep.click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible({ timeout: 2200 });
    await expect(button(page, 'Abilities')).toBeHidden();
    await expect(button(page, 'Move again')).toBeInViewport({ ratio: .98 });
    const { world } = await worldFile(page);
    expect(world.id).not.toBe(original.id);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    const [item] = world.objects;
    expect(item.sketch.grid).toEqual(original.sketch.grid);
    expect(item.swim).toBeUndefined();
    expect(item.abilities?.enabled ?? []).toEqual([]);
    expect(terrainCell(world.terrain!, { x: Math.floor(item.x), y: -1, z: Math.floor(item.z) })).toBe('Water');
    await button(page, 'Close').click();
    await picture(page, 'water-arrival');
    await button(page, 'Undo placement').click();
    const { world: empty } = await worldFile(page);
    expect(empty.id).toBe(world.id);
    expect(empty.objects).toHaveLength(0);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

test('keep Float through an island preview, a failed library save and an offline retry', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    for (
        const name of [
            'Choose world',
            'Blank world',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Powers',
            'Abilities',
            'Float',
            'Keep ability',
            'Place preview',
            'Rotate',
            'Water',
            'Visit Archipelago'
        ]
    ) {
        await button(page, name).click({ timeout: 4500 });
    }
    const preview = page.getByRole('dialog', { name: 'Water in Archipelago' });
    await expect(preview).toBeVisible({ timeout: 2100 });
    const keep = preview.getByRole('button', { name: 'Keep here', exact: true });
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await failDatabaseOpen(page, 'fjordfall-library', 'once');
    await keep.click();
    await expect(preview.getByRole('alert')).toContainText(/could not save/i);
    await expect(keep).toBeEnabled();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(keep).toBeInViewport({ ratio: .98, timeout: 1800 });
    await picture(page, 'retry');
    await keep.click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible({ timeout: 2200 });
    await expect(button(page, 'Abilities')).toBeHidden();
    await expect(button(page, 'Move again')).toBeInViewport({ ratio: .98 });
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    const [boat] = world.objects;
    expect(boat.abilities?.enabled).toEqual(['Float']);
    expect(boat.turns).toBe(1);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

for (const destination of ['Archipelago', 'Fjordfall']) {
    test('Play reaches the saved creation in ' + destination, async ({ page }) => {
        await page.goto('/');
        for (
            const name of [
                ...destination === 'Archipelago' ? ['Choose world', 'Blank world'] : ['Start drawing'],
                'Ideas',
                'Use starter',
                'Make 3D',
                'Place preview'
            ]
        ) {
            await button(page, name).click();
        }
        if (destination === 'Archipelago') {
            await button(page, 'Water').click();
            await button(page, 'Visit Archipelago').click();
            await page.getByRole('dialog').getByRole('button', { name: 'Keep here' }).click();
        }
        else {
            await placementPrecision(page);
            await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('7');
            await button(page, 'Place here').click();
        }
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Enter world').click();
        await expect(button(page, 'Edit world')).toBeVisible();
        await expect(button(page, 'Actions for Creation 1')).toBeInViewport({ ratio: .98, timeout: 2300 });
    });
}
