import { expect, test } from '@playwright/test';

import { art } from '../../../apps/fjordfall/audit/art.ts';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { sketches } from '../../../apps/fjordfall/audit/wonder/sketches.ts';
import { computeToyForms } from '../../../apps/fjordfall/src/drawing/forms/compute-toy-forms.ts';
import { depthVariants } from '../../../apps/fjordfall/src/drawing/forms/depth-variants.ts';
import { button, worldFile } from './studio-controls.ts';

test('compare body profiles on a phone and keep the source offline', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const label of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, label).click();
    }
    const initial = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    for (
        const label of ['Shape', 'Try shapes', 'Round', 'My original', 'Tapered']
    ) {
        const control = button(page, label);
        await expect(control).toBeInViewport({ ratio: 1, timeout: 3500 });
        await control.click();
    }
    await button(page, 'Use shape').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).toEqual(initial);
});

for (const [subject, profile] of [['chair', 'Deep band'], ['octopus', 'Fan out']] as const) {
    test('compare and undo ' + profile, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/');
        await button(page, 'Start drawing').click();
        await button(page, 'Draw mine').click();
        art[subject] = sketches[subject];
        await drawRecipe(page, subject);
        await button(page, 'Make 3D').click();
        const initial = (await worldFile(page)).world.sketch;
        await page.keyboard.press('Escape');
        await button(page, 'Shape').click();
        await button(page, 'Try shapes').click();
        const option = button(page, profile);
        await expect(option).toBeInViewport({ ratio: 1 });
        await option.click();
        for (const label of ['Camera', 'Side', 'Done', 'My original', profile, 'Use shape']) {
            await button(page, label).click();
        }
        expect((await worldFile(page)).world.sketch).toEqual(initial);
        await page.keyboard.press('Escape');
        await button(page, 'Undo').click();
        await button(page, 'Redo').click();
        await button(page, 'Place in world').click();
        await button(page, 'Place').click();
        const { world } = await worldFile(page);
        const variants = depthVariants(computeToyForms(initial, false, true).plush);
        expect(world.objects[0].sketch).toEqual(subject === 'chair' ? variants.band : variants.fan);
    });
}
