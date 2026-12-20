import { expect, test } from '@playwright/test';
import { subjects } from '../../../apps/fjordfall/audit/challenge/subjects.ts';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { drawings } from '../../../apps/fjordfall/audit/playing/drawings.ts';
import { art } from '../../../apps/fjordfall/audit/strokes.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { button, worldFile } from './studio-controls.ts';

test('keep the racing stripe and two separate tyre tracks on a broad car', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    art.sports = drawings.sports;
    await drawRecipe(page, 'sports');
    for (
        const label of [
            'Make 3D',
            'Shape',
            'Try shapes',
            'Full body',
            'My original',
            'Full body',
            'Use shape',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, label).click({ timeout: 3500 });
    }
    const { world } = await worldFile(page);
    const model = world.objects[0].sketch;
    const { cells } = computeVolume(model);
    const column = (x: number, y: number) =>
        Array.from({ length: model.depth }, (_, z) => cells[z * AREA + y * GRID_SIZE + x]);
    expect(column(35, 35).filter(Boolean).length).toBeGreaterThan(12);
    expect(column(35, 35).find(Boolean)).toBe(2);
    for (const hub of [16, 48]) {
        const tyre = column(hub, 46);
        expect(tyre[0]).toBeTruthy();
        expect(tyre[tyre.length - 1]).toBeTruthy();
        expect(tyre[Math.floor(tyre.length / 2)]).toBe(0);
    }
});

test('review openings before giving the teapot a fuller body', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    art.teapot = drawings.teapot;
    await drawRecipe(page, 'teapot');
    for (const label of ['Make 3D', 'Shape', 'Try shapes', 'Round', 'Check holes', 'Cancel preview']) {
        await button(page, label).click({ timeout: 3000 });
    }
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    await button(page, 'Check holes').click();
    await button(page, 'Openings').click();
    await button(page, 'Fill').click();
    const keep = button(page, 'Keep open');
    await expect(keep).toHaveAttribute('aria-pressed', 'false');
    await keep.click();
    await expect(keep).toHaveAttribute('aria-pressed', 'true');
    for (const label of ['Try shapes', 'Full body', 'Use shape', 'Place in world', 'Place']) {
        await button(page, label).click({ timeout: 3500 });
    }
    const { world } = await worldFile(page);
    const model = world.objects[0].sketch;
    const { cells } = computeVolume(model);
    for (let z = 0; z < model.depth; z++) {
        expect(cells[z * AREA + 32 * GRID_SIZE + 53]).toBe(0);
    }
    expect(cells[Math.floor(model.depth / 2) * AREA + 32 * GRID_SIZE + 59]).toBeTruthy();
});

test('the narrow bicycle keeps the rim on the centre plane', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    art.bicycle = subjects.bicycle;
    await drawRecipe(page, 'bicycle');
    for (const label of ['Make 3D', 'Shape', 'Try shapes', 'Full body', 'Use shape', 'Place in world', 'Place']) {
        await button(page, label).click({ timeout: 3500 });
    }
    const { world } = await worldFile(page);
    const model = world.objects[0].sketch;
    const { cells } = computeVolume(model);
    const centre = Math.floor(model.depth / 2) * AREA;
    expect(Array.from(cells.slice(centre, centre + AREA))).toEqual(model.grid);
});
