import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { drawRecipe } from './drawings/draw-recipe.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function chooseSpot(page: Page) {
    await button(page, 'Make 3D').click();
    await page.getByLabel('Creation workshop', { exact: true }).waitFor();
    if (await button(page, 'Use shape').isVisible()) {
        await button(page, 'Use shape').click();
    }
    await button(page, 'Choose spot').click();
    await expect(button(page, 'Place here')).toBeEnabled();
}

test('a house and squid get separate editable previews and survive offline', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'house', [
        [6, 'Pencil', [19, 28, 31, 18, 44, 28, 44, 43, 19, 43, 19, 28], [30, 32]],
        [3, 'Brush', [31, 35, 31, 43]]
    ]);
    await chooseSpot(page);
    const size = page.getByRole('combobox', { name: 'Creation size' });
    await picture(page, 'house');
    await expect(size).toHaveValue('1');
    await button(page, 'Place here').click();
    await button(page, 'Draw another').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'squid', [
        [5, 'Pencil', [20, 33, 24, 22, 32, 18, 40, 22, 44, 33, 20, 33], [30, 26]],
        [5, 'Brush', [22, 32, 19, 44, 27, 34, 30, 44, 35, 32, 39, 44, 42, 32]],
        [0, 'Brush', [28, 28, 28, 29]]
    ]);
    await chooseSpot(page);
    for (const [width, height] of [[320, 568], [568, 320], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(size).toBeInViewport({ ratio: .98 });
        await expect(page.getByText('Drag to move')).toBeInViewport({ ratio: .98 });
        await expect(button(page, 'Place here')).toBeInViewport({ ratio: .98 });
        await picture(page, 'squid-' + width);
    }
    await expect(size).toHaveValue('1');
    const canvas = page.getByLabel('Fjordfall landscape', { exact: true });
    const box = (await canvas.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 46, y, { steps: 5 });
    await page.mouse.up();
    await expect(button(page, 'Undo adjustment')).toBeEnabled();
    await size.selectOption('0.75');
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [house, squid] = world.objects;
    expect(squid.scale).toBe(.75);
    expect(squid.sketch.grid).not.toEqual(house.sketch.grid);
    expect(Math.hypot(squid.x - house.x, squid.z - house.z)).toBeGreaterThan(1);
});
