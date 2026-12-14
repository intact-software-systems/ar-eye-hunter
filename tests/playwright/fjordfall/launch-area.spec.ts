import { expect, test } from '@playwright/test';

import { createTerrain, type TerrainMaterial } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('launch a boat in a distant painted lake and undo a second map choice', async ({ page, hasTouch }) => {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = 52; x < 68; x++) {
        for (let z = -8; z < 8; z++) {
            for (let y = -4; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 7), edits };
    const lake = { ...createWorld('lake'), name: 'Moon lake', terrain };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'lake.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(lake))
    });
    await expect(button(page, 'Worlds')).toHaveText('Moon lake');
    for (
        const name of [
            'Create',
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Launch as…',
            'Boat',
            'Moon lake · 0 objects'
        ]
    ) {
        await button(page, name).click();
    }
    const map = page.getByLabel('World map', { exact: true });
    await expect(map).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await map.press('ArrowLeft');
    await button(page, 'Preview here').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await expect(button(page, 'Set sail')).toHaveCount(0);
    if (hasTouch) {
        const box = await map.boundingBox();
        if (!box) {
            throw Error('Missing map');
        }
        await map.tap({ position: { x: box.width * 188 / 256, y: box.height / 2 } });
    }
    else {
        await map.press('ArrowRight');
        for (let i = 0; i < 6; i++) {
            await map.press('Shift+ArrowRight');
        }
    }
    await picture(page, 'launch-area');
    await button(page, 'Preview here').click();
    const preview = page.getByLabel('Boat placement preview');
    await expect(preview).toBeVisible();
    const first = await page.getByText(/Moon lake · Water/).innerText();
    await button(page, 'Choose on map').click();
    await map.press('ArrowDown');
    await button(page, 'Preview here').click();
    await expect(preview).toBeVisible();
    await expect(page.getByText(/Moon lake · Water/)).not.toHaveText(first);
    await button(page, 'Undo placement').click();
    await expect(page.getByText(/Moon lake · Water/)).toHaveText(first);
    await picture(page, 'launch-lake-preview');
    await button(page, 'Set sail').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(Math.abs(world.objects[0].x - 60)).toBeLessThan(2);
    expect(Math.abs(world.objects[0].z)).toBeLessThan(2);
    expect(world.terrain).toEqual(terrain);
});

test('try a distant building site, back out of a map change and cancel without creating the world', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…', 'Building', 'Blank world']) {
        await button(page, name).click();
    }
    const site = page.getByText(/Blank world · Land/);
    const initial = await site.innerText();
    await button(page, 'Choose on map').click();
    const map = page.getByLabel('World map', { exact: true });
    for (let i = 0; i < 7; i++) {
        await map.press('Shift+ArrowRight');
    }
    const workshop = page.getByRole('dialog', { name: 'Bring to life' });
    const zoom = workshop.getByRole('button', { name: 'Zoom in' });
    await zoom.click();
    for (let i = 0; i < 3; i++) {
        await map.press('Shift+ArrowRight');
    }
    await expect(zoom).toBeVisible();
    const canvas = await map.boundingBox();
    const marker = await workshop.locator('.map-surface b').boundingBox();
    if (!canvas || !marker) {
        throw Error('Missing map or selection marker');
    }
    expect(marker.x + marker.width / 2).toBeGreaterThanOrEqual(canvas.x);
    expect(marker.x + marker.width / 2).toBeLessThan(canvas.x + canvas.width);
    for (let i = 0; i < 3; i++) {
        await map.press('Shift+ArrowRight');
    }
    await expect(workshop.getByRole('status')).toContainText('127.5,');
    for (let i = 0; i < 5; i++) {
        await map.press('Shift+ArrowLeft');
    }
    await button(page, 'Preview here').click();
    await expect(site).toContainText('77.5,');
    const moved = await site.innerText();
    await button(page, 'Choose on map').click();
    await map.press('Shift+ArrowLeft');
    await button(page, 'Back').click();
    await expect(site).toHaveText(moved);
    await button(page, 'Undo placement').click();
    await expect(site).toHaveText(initial);
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await expect(button(page, 'Worlds')).toHaveText('Fjordfall');
    const { world } = await worldFile(page);
    expect(world.objects).toEqual([]);
    expect(world.sketch.grid.some(Boolean)).toBe(true);
    await expect(button(page, 'Blank world · 0 objects')).toHaveCount(0);
});
