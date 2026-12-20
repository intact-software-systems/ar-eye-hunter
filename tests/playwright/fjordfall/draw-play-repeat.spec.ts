import { expect, test, type Page } from '@playwright/test';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { button, picture, worldFile } from './studio-controls.ts';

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

test('fish, bird and house stay in one world while a fourth drawing is unfinished', async ({ page, context }) => {
    await page.goto('/');
    await tap(page, 'Start drawing');
    await draw(page, 'fish');
    await tap(page, 'Bring to life', 'Swim', 'Choose world', 'Archipelago', 'Keep here');
    await page.keyboard.down('w');
    await page.waitForTimeout(650);
    await page.keyboard.up('w');
    await picture(page, 'cove');
    await tap(page, 'Keep here', 'Draw another');
    await picture(page,'fresh');
    await draw(page, 'bird');
    await tap(page, 'Bring to life', 'Fly', 'Preview here', 'Keep here · Take flight');
    await page.keyboard.down('r');
    await page.waitForTimeout(700);
    await page.keyboard.up('r');
    await tap(page, 'Keep here', 'Draw another');
    await picture(page,'second');
    await draw(page, 'house');
    await tap(page, 'Bring into my world', 'Land', 'Rotate', 'Keep here');
    await expect(button(page, 'Draw another')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(3);
    await tap(page, 'Close', 'Undo', 'Redo', 'Draw another', 'Draw mine');
    await drawRecipe(page, 'fourth', [[4, 'Brush', [23, 21, 41, 41]]]);
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

test('a preview is distinct from a saved home and retrying the same spot leaves one house', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await tap(page, 'Start drawing');
    await draw(page, 'house');
    await tap(page, 'Bring into my world');
    await expect(button(page, 'Preview')).toBeVisible();
    await expect(button(page, 'Saved')).toHaveCount(0);
    await expect(page.getByText('Finding a home · Fjordfall')).toBeVisible();
    await expect(button(page, 'Keep here')).toBeInViewport({ ratio: .98 });
    await picture(page, 'before');
    await button(page, 'Keep here').dblclick();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await picture(page, 'after');
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    await tap(page, 'Close', 'Reposition', 'Rotate', 'Keep here');
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    const { world: rotated } = await worldFile(page);
    expect(rotated.objects).toHaveLength(1);
    expect(rotated.objects[0].id).toBe(world.objects[0].id);
    expect(rotated.objects[0].turns).not.toBe(world.objects[0].turns);
});
