import { expect, test } from '@playwright/test';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { drawings } from '../../../apps/fjordfall/audit/playing/drawings.ts';
import { art } from '../../../apps/fjordfall/audit/strokes.ts';
import { button, worldFile } from './studio-controls.ts';
test('Drive now uses the two painted tyres and starts nose first', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    art.sports = drawings.sports;
    await drawRecipe(page, 'sports');
    for (const label of ['Make 3D', 'Shape', 'Try shapes', 'Round', 'Use shape', 'Bring to life', 'Drive now']) {
        await button(page, label).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    const [car] = (await worldFile(page)).world.objects;
    expect(car.travelDesign?.wheels).toBeUndefined();
    expect(car.parts?.map((part) => part.name)).toEqual(['Left wheel', 'Right wheel']);
    expect(car.forward).toBe(3);
});
